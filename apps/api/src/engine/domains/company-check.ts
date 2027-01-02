import { type CompanyCheck, repositories } from "@huglead/db";
import { routes } from "@huglead/shared/constants";
import type { CompanyStanding } from "@huglead/shared/dtos";
import { hostWithoutWww, isMailboxHost, isOnDomain, isProfileHost } from "@huglead/shared/utils";
import { env } from "../../env.js";
import { emailService } from "../../services/email.service.js";
import { isPublicEnding } from "../preview/limit-keys.js";
import { reportFailure } from "../report-failure.js";
import { isInboxkitSetUp } from "../vendors/inboxkit.js";
import { parseWebUrl } from "../web-url.js";

interface Member {
  organizationId: string;
  userId: string;
}

export interface Company {
  site: string;
  standing: Exclude<CompanyStanding, "no_website">;
  website: string;
}

function isOwnSite(email: string, site: string): boolean {
  const host = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return isOnDomain(host, site) && !isMailboxHost(host) && !isPublicEnding(site);
}

function checkedPart(website: URL): string {
  const site = hostWithoutWww(website);
  return isProfileHost(site) ? `${site}${website.pathname}` : site;
}

export async function readCompany({ organizationId, userId }: Member): Promise<Company | null> {
  const [product, user, check] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.user.findById(userId),
    repositories.companyCheck.findByOrganizationId(organizationId),
  ]);
  const website = parseWebUrl(product?.url ?? "");

  if (website === null) {
    return null;
  }

  const site = hostWithoutWww(website);
  const company = { site, website: website.href };

  if (isOwnSite(user?.email ?? "", site)) {
    return { ...company, standing: "passed" };
  }

  if (check === null || checkedPart(new URL(check.website)) !== checkedPart(website)) {
    return { ...company, standing: "unchecked" };
  }

  return { ...company, standing: check.passedAt === null ? "waiting" : "passed" };
}

export async function tellAboutCheck(
  check: Pick<CompanyCheck, "organizationId" | "passedAt" | "requestedAt" | "userId" | "website">,
): Promise<void> {
  const { organizationId, passedAt, requestedAt, userId, website } = check;
  const [organization, user] = await Promise.all([
    repositories.organization.findById(organizationId),
    userId === null ? null : repositories.user.findById(userId),
  ]);

  if (organization === null || user === null) {
    return;
  }

  const { name: organizationName, slug } = organization;
  const key = `company-check:${organizationId}:${String(requestedAt.getTime())}`;

  if (passedAt === null) {
    await emailService.sendCompanyCheckRequest({
      idempotencyKey: `${key}:request`,
      loginEmail: user.email,
      organizationName,
      website,
    });
    await repositories.companyCheck.mark(check, "supportToldAt", new Date());
  } else {
    await emailService.sendCompanyCheckPassed({
      domainsUrl: new URL(routes.organizationDomains(slug), env.APP_URL).href,
      idempotencyKey: `${key}:passed`,
      organizationName,
      toEmail: user.email,
    });
    await repositories.companyCheck.mark(check, "personToldAt", new Date());
  }
}

export async function tellAboutChecks(): Promise<void> {
  if (!isInboxkitSetUp()) {
    return;
  }

  for (const check of await repositories.companyCheck.listUntold()) {
    await reportFailure("company_check_email", () => tellAboutCheck(check), {
      organizationId: check.organizationId,
    });
  }
}
