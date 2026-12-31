import type { CampaignProduct, Company, LeadWithContext } from "@huglead/db";
import {
  companiesOf,
  employerOf,
  knownCompanyOf,
  namedEmployerOf,
  provenCompanyOf,
  withoutGuessedPerson,
} from "../enrichment/company.js";
import { isRuledOut } from "./employer.js";
import { isExcludedPerson } from "./exclusions.js";
import { isMismatch, UNKNOWN_FACTS } from "./mismatch.js";

interface ShownEmployer {
  company: Company | undefined;
  isUnknown: boolean;
  key: string | null;
  stated: Pick<Company, "domain" | "linkedinUrl" | "name"> & typeof UNKNOWN_FACTS;
}

interface ShownLead {
  lead: LeadWithContext;
  product: CampaignProduct;
}

function shownEmployerOf(lead: LeadWithContext, found: Company | undefined): ShownEmployer {
  const known = knownCompanyOf(lead);
  const company = provenCompanyOf(lead, found);
  const { domain, linkedinUrl } = company ?? known;
  const identity = company?.id ?? known.id ?? known.domain ?? known.linkedinUrl;

  return {
    company: found,
    isUnknown: identity !== null && !company?.enrichedAt,
    key: identity ?? found?.id ?? namedEmployerOf(lead)?.id ?? null,
    stated: { ...UNKNOWN_FACTS, domain, linkedinUrl, name: company?.name ?? known.name },
  };
}

async function withEmployers<T extends Pick<ShownLead, "lead">>(
  shown: readonly T[],
): Promise<Array<T & { employer: ShownEmployer }>> {
  const companies = await companiesOf(
    shown.map(({ lead }, index) => ({ ...lead, id: String(index) })),
  );

  return shown.map((each, index) => ({
    ...each,
    employer: shownEmployerOf(each.lead, companies.get(String(index))),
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
  const isNobodysLead = shown.some(({ employer: { company }, lead, product }) =>
    isRuledOut(employerOf(lead, company), product),
  );

  return isNobodysLead
    ? undefined
    : shown.find(
        ({ employer: { isUnknown, key, stated: company }, lead, product }) =>
          isUnknown &&
          !asked.has(key) &&
          !isExcludedPerson(withoutGuessedPerson(lead).person, product.exclusions) &&
          !isMismatch({ company, person: null }, product),
      )?.lead;
}
