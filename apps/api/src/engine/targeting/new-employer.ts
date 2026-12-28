import type { CampaignProduct, Company, LeadWithContext } from "@huglead/db";
import { companiesOf, knownCompanyOf, namedEmployerOf } from "../enrichment/company.js";
import { isMismatch, isOwnEmployee } from "./mismatch.js";

const UNKNOWN_FACTS = { country: null, industry: null, location: null, size: null, type: null };

interface Employer {
  isUnknown: boolean;
  key: string | null;
  stated: Pick<Company, "domain" | "linkedinUrl" | "name"> & typeof UNKNOWN_FACTS;
}

interface ShownLead {
  lead: LeadWithContext;
  product: CampaignProduct;
}

function employerOf(lead: LeadWithContext, company: Company | undefined): Employer {
  const known = knownCompanyOf(lead);
  const { domain, linkedinUrl } = company ?? known;
  const identity = company?.id ?? known.id ?? known.domain ?? known.linkedinUrl;

  return {
    isUnknown: identity !== null && !company?.enrichedAt,
    key: identity ?? namedEmployerOf(lead)?.id ?? null,
    stated: { ...UNKNOWN_FACTS, domain, linkedinUrl, name: company?.name ?? known.name },
  };
}

async function withEmployers<T extends Pick<ShownLead, "lead">>(
  shown: readonly T[],
): Promise<Array<T & { employer: Employer }>> {
  const companies = await companiesOf(
    shown.map(({ lead }, index) => ({ ...lead, id: String(index) })),
  );

  return shown.map((each, index) => ({
    ...each,
    employer: employerOf(each.lead, companies.get(String(index))),
  }));
}

async function employerKeysOf(leads: readonly LeadWithContext[]): Promise<Set<string | null>> {
  const shown = await withEmployers(leads.map((lead) => ({ lead })));
  return new Set(shown.map(({ employer }) => employer.key));
}

export async function findNewEmployer(
  fitting: readonly ShownLead[],
  lookedUp: readonly LeadWithContext[],
): Promise<LeadWithContext | undefined> {
  const [asked, shown] = await Promise.all([employerKeysOf(lookedUp), withEmployers(fitting)]);
  return shown.find(({ employer: { key } }) => key !== null && !asked.has(key))?.lead;
}

export async function findWorthLookingUp(
  refused: readonly ShownLead[],
  lookedUp: readonly LeadWithContext[],
): Promise<LeadWithContext | undefined> {
  const [asked, shown] = await Promise.all([employerKeysOf(lookedUp), withEmployers(refused)]);
  const isOwn = shown.some(({ employer: { stated: company }, lead: { person }, product }) =>
    isOwnEmployee({ company, person }, product),
  );

  return isOwn
    ? undefined
    : shown.find(
        ({ employer: { isUnknown, key, stated: company }, product }) =>
          isUnknown && !asked.has(key) && !isMismatch({ company, person: null }, product),
      )?.lead;
}
