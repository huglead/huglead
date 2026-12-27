import {
  type BrandCheck,
  type Company,
  type LeadStatus,
  LeadStatus as leadStatuses,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import type { CompanyLookupState } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import { hasUsableKey, isMissingKey, reportMissingKey } from "../missing-key.js";
import { isMonthlyCapReached, reserveMonthly, settledRead } from "../monthly-cap.js";
import { copyLogo } from "../pictures.js";
import { type Brand, lookUpDomainBrand } from "../profile/competitors.js";
import { reportFailure } from "../report-failure.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { brandFactsOf, logoUrlsOf } from "./brand-facts.js";
import { isBrandOfCompany, ownDomainOf } from "./company-identity.js";
import { companiesOf, knownCompanyOf } from "./company.js";

interface DueCompany extends Pick<Company, "brandCheckedAt" | "id" | "linkedinUrl" | "name"> {
  domain: string;
}

const { claimMs, refreshMs, requestLifetimeMs, waitMs, ...cap } = engineConstants.companyBrand;

const LOOKED_UP_STATUSES: ReadonlySet<LeadStatus> = new Set([
  leadStatuses.ready,
  leadStatuses.contacted,
  leadStatuses.replied,
  leadStatuses.meeting,
  leadStatuses.won,
]);

function brandCheckNow(): BrandCheck {
  const now = new Date();
  return { checkedBefore: new Date(now.getTime() - refreshMs), now };
}

function dueCompanyOf(company: Company, lead: LeadWithContext): DueCompany | null {
  const { brandCheckedAt, id, linkedinUrl } = company;
  const name = company.name ?? knownCompanyOf(lead).name;
  const domain = ownDomainOf({ domain: company.domain, name });
  const isDue = brandCheckedAt === null || brandCheckedAt < brandCheckNow().checkedBefore;

  return isDue && domain !== null ? { brandCheckedAt, domain, id, linkedinUrl, name } : null;
}

export function companyLookupOf(company: Company | undefined): CompanyLookupState | null {
  const requestedAt = company?.brandRequestedAt?.getTime() ?? 0;
  return requestedAt > Date.now() - requestLifetimeMs ? "searching" : null;
}

async function sendRequest(companyId: string, leadId: string): Promise<void> {
  const check = brandCheckNow();
  const requestedBefore = new Date(check.now.getTime() - requestLifetimeMs);

  if (!(await repositories.company.requestBrand(companyId, { ...check, requestedBefore }))) {
    return;
  }

  try {
    await enqueue({ type: "company.brand", companyId, leadId });
  } catch (err) {
    await repositories.company.endBrandRequest(companyId);
    throw err;
  }
}

/** Starts the paid lookup of the company behind a lead that a member opened, when it is due. */
export async function requestCompanyBrand(lead: LeadWithContext): Promise<void> {
  const { id: leadId, organizationId, status } = lead;

  if (!LOOKED_UP_STATUSES.has(status)) {
    return;
  }

  await reportFailure(
    "company_brand_request",
    async () => {
      const stored = (await companiesOf([lead])).get(leadId);
      const company = stored === undefined ? null : dueCompanyOf(stored, lead);

      if (company === null) {
        return;
      }

      if (!hasUsableKey("CONTEXT_DEV_API_KEY")) {
        await reportMissingKey("CONTEXT_DEV_API_KEY");
      } else if (!(await isMonthlyCapReached(organizationId, cap))) {
        await sendRequest(company.id, leadId);
      }
    },
    { leadId },
  );
}

async function askOnce(
  { brandCheckedAt, domain, id }: DueCompany,
  recordUsage: RecordUsage,
): Promise<Brand | null> {
  // The check is stored before the call, so a call that may have cost money is never repeated.
  if (!(await repositories.company.startBrandCheck(id, brandCheckNow()))) {
    return null;
  }

  try {
    return await lookUpDomainBrand({ domain, operation: cap.operation, recordUsage, waitMs });
  } catch (err) {
    if (isMissingKey(err) || (err instanceof VendorError && err.isFree)) {
      await repositories.company.undoBrandCheck(id, brandCheckedAt);
    }

    throw err;
  }
}

async function paidBrandOf(
  company: DueCompany,
  { id: leadId, productId }: LeadWithContext,
): Promise<Brand | null> {
  const id = `company-brand:${randomUUID()}`;
  const isReserved = await reserveMonthly({
    ...cap,
    id,
    leadId,
    productId,
    provider: "context_dev",
  });

  return isReserved
    ? settledRead(id, "company_brand_cost", async (recordUsage) => askOnce(company, recordUsage))
    : null;
}

async function fillInCompany(companyId: string, leadId: string): Promise<void> {
  const [stored, lead] = await Promise.all([
    repositories.company.findById(companyId),
    repositories.lead.findById(leadId),
  ]);

  if (stored === null || lead === null) {
    return;
  }

  const company = dueCompanyOf(stored, lead);
  const brand = company === null ? null : await paidBrandOf(company, lead);

  if (company === null || brand === null) {
    return;
  }

  if (!isBrandOfCompany(company, brand)) {
    console.log(JSON.stringify({ message: "company_brand_of_another", companyId, leadId }));
    return;
  }

  await repositories.company.saveBrand(companyId, brandFactsOf(brand));
  await copyLogo(companyId, logoUrlsOf(brand), engineConstants.pictures.timeoutMs);
}

export async function lookUpCompanyBrand(companyId: string, leadId: string): Promise<void> {
  const claimKey = `engine:company-brand:${companyId}`;

  if (!(await claimOnce(claimKey, claimMs))) {
    return;
  }

  try {
    await fillInCompany(companyId, leadId);
  } finally {
    await repositories.company.endBrandRequest(companyId);
    await releaseClaim(claimKey);
  }
}
