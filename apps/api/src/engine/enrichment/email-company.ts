import { type Company, type LeadWithContext, repositories } from "@huglead/db";
import { mailboxHosts } from "@huglead/shared/constants";
import type { LeadEmailAtDto } from "@huglead/shared/dtos";
import { isOnDomain } from "@huglead/shared/utils";
import { authorOf, leadCompanyOf, shownPersonOf } from "../lead-facts.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import { isNamedAfter, ownDomainOf } from "./company-identity.js";
import { shownEmployerOf } from "./contact-clues.js";
import { companyDomainOf } from "./lead-profile.js";

function isMailbox(host: string): boolean {
  return [...mailboxHosts].some((provider) => isOnDomain(host, provider));
}

async function storedNameOf(domain: string): Promise<string | null> {
  const [company] = await repositories.company.listByKeys({
    domains: [domain],
    ids: [],
    linkedinUrls: [],
  });

  return cleanUntrustedField(company?.name);
}

function shownDomainOf(
  lead: LeadWithContext,
  company: Company | undefined,
  shownName: string | null,
): string | null {
  const topSignal = authorOf(lead);
  const signalDomain = companyDomainOf({ topSignal });
  const signalName = topSignal?.companyName ?? signalDomain ?? "";
  const companyDomain = isSameCompanyName(signalName, shownName ?? "") ? signalDomain : null;
  const asked = { ...lead, topSignal: topSignal === null ? null : { ...topSignal, companyDomain } };

  return (
    (company === undefined ? null : ownDomainOf(company)) ??
    shownEmployerOf(asked, company).domain ??
    companyDomain
  );
}

export async function emailAtOf(
  lead: LeadWithContext,
  company: Company | undefined,
): Promise<LeadEmailAtDto | null> {
  const { email } = shownPersonOf(lead);

  if (email === null || lead.editedEmail !== null) {
    return null;
  }

  const host = email.slice(email.lastIndexOf("@") + 1).toLowerCase();

  if (isMailbox(host)) {
    return { kind: "mailbox", name: host };
  }

  const shownName = leadCompanyOf(lead, company);
  const domain = shownDomainOf(lead, company, shownName);

  if ((domain !== null && isOnDomain(host, domain)) || isNamedAfter(host, shownName)) {
    return { kind: "company", name: shownName ?? host };
  }

  const name = await storedNameOf(host);

  if (shownName !== null && isSameCompanyName(name ?? "", shownName)) {
    return { kind: "company", name: shownName };
  }

  const isElsewhere = domain !== null && shownName !== null;
  return { kind: isElsewhere ? "other_company" : "unconfirmed", name: name ?? host };
}
