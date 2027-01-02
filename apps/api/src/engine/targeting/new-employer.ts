import type { CampaignProduct, Company, LeadWithContext } from "@huglead/db";
import {
  companiesOf,
  employerOf,
  judgedFactsOf,
  knownCompanyOf,
  namedEmployerOf,
  provenCompanyOf,
} from "../enrichment/company.js";
import { isRuledOut } from "./employer.js";
import { isExcluded } from "./exclusions.js";
import { isThrowaway } from "./throwaway.js";

interface ShownEmployer {
  company: Company | undefined;
  isUnknown: boolean;
  key: string | null;
}

interface ShownLead {
  lead: LeadWithContext;
  product: CampaignProduct;
}

function shownEmployerOf(lead: LeadWithContext, found: Company | undefined): ShownEmployer {
  const known = knownCompanyOf(lead);
  const company = provenCompanyOf(lead, found);
  const identity = company?.id ?? known.id ?? known.domain ?? known.linkedinUrl;

  return {
    company: found,
    isUnknown: identity !== null && !company?.enrichedAt,
    key: identity ?? found?.id ?? namedEmployerOf(lead)?.id ?? null,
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
        ({ employer: { company, isUnknown, key }, lead, product }) =>
          isUnknown &&
          !asked.has(key) &&
          !isThrowaway(lead) &&
          !isExcluded(judgedFactsOf(lead, company), product.exclusions),
      )?.lead;
}
