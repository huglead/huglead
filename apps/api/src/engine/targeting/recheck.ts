import {
  type Company,
  LeadStatus,
  type LeadToRecheck,
  type RecheckScope,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { enqueueAll } from "../enqueue.js";
import {
  companiesOf,
  judgedFactsOf,
  type JudgedLead,
  provenCompanyOf,
} from "../enrichment/company.js";
import type { EngineMessageOf } from "../messages.js";
import { isExcluded, isExcludedEmployer, isExcludedHeadline, namesEmployer } from "./exclusions.js";

interface LeftOut {
  exceptId?: string;
  readerId?: string;
}

const RECHECK_DELAY_MS = time.ONE_MINUTE;
const ONCE_SAVED = { delaySeconds: RECHECK_DELAY_MS / time.ONE_SECOND };

export function unnamedExclusionsOf(
  lead: JudgedLead,
  company: Company | undefined,
  exclusions: readonly string[],
): string[] {
  const { account, employer, person } = judgedFactsOf(lead, company);
  const headlines = [
    lead.topSignal?.authorHeadline,
    ...[person, account].flatMap((described) => [described?.headline, described?.role]),
  ].filter((headline) => headline != null);

  return exclusions.filter(
    (exclusion) =>
      !isExcludedEmployer(employer, [exclusion]) &&
      !headlines.some((headline) => namesEmployer(headline, exclusion)),
  );
}

export function newsFor(
  lead: JudgedLead,
  company: Company | undefined,
  exclusions: readonly string[],
): Record<"news" | "words", string[]> {
  const facts = judgedFactsOf(lead, company);
  const headline = lead.topSignal?.authorHeadline ?? null;
  const unnamed = unnamedExclusionsOf(lead, company, exclusions);
  const words = unnamed.filter(
    (exclusion) => isExcluded(facts, [exclusion]) || isExcludedHeadline(headline, [exclusion]),
  );

  return { news: unnamed.filter((exclusion) => !words.includes(exclusion)), words };
}

function recheckOf(
  lead: LeadToRecheck,
  company: Company | undefined,
): Array<EngineMessageOf<"lead.recheck">> {
  const { news, words } = newsFor(lead, company, lead.exclusions);

  return news.length + words.length === 0
    ? []
    : [{ type: "lead.recheck", leadId: lead.id, news, ...(words.length > 0 && { words }) }];
}

// Call it before the new facts are saved: a retry after that finds them known and tells nobody.
// A reader that is still new is placed by what it read, so only a shown one is judged again.
export async function queueRechecks(
  scope: RecheckScope,
  { exceptId, readerId }: LeftOut = {},
): Promise<void> {
  const listed = await repositories.lead.listForRecheck(scope);
  const leads = listed.filter(
    ({ id, status }) => id !== exceptId && (id !== readerId || status !== LeadStatus.new),
  );
  const companies = await companiesOf(leads);

  await enqueueAll(
    leads.flatMap((lead) => recheckOf(lead, companies.get(lead.id))),
    ONCE_SAVED,
  );
}

export async function queueRecheckSince(leadId: string, leftAt: Date): Promise<void> {
  // A recheck that was queued just before found the lead gone.
  const since = new Date(leftAt.getTime() - RECHECK_DELAY_MS);
  const leads = await repositories.lead.listForRecheck({ leadId });
  const companies = await companiesOf(leads);
  const isNew = (readAt: Date | null | undefined): boolean => readAt != null && readAt > since;

  const rechecks = leads.flatMap((lead) => {
    const { contactFromSite, contactPerson, linksCheckedAt, person } = lead;
    const company = provenCompanyOf(lead, companies.get(leadId));
    const isPersonNew = isNew(person?.enrichedAt ?? person?.updatedAt);
    const isCompanyNew = isNew(company?.enrichedAt);
    const isAccountNew =
      contactFromSite !== null && [linksCheckedAt, contactPerson?.enrichedAt].some(isNew);
    const before = {
      ...lead,
      contactPerson: isAccountNew ? null : contactPerson,
      person: isPersonNew ? null : person,
    };

    return isPersonNew || isCompanyNew || isAccountNew
      ? recheckOf(before, isCompanyNew ? undefined : company)
      : [];
  });

  await enqueueAll(rechecks, ONCE_SAVED);
}
