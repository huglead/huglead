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
import { accountAfterRead, isThrowaway, type PostAuthor, type RedditAccount } from "./throwaway.js";

interface RecheckOptions {
  exceptId?: string;
  found?: RedditAccount;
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
  author: PostAuthor = lead,
): Array<EngineMessageOf<"lead.recheck">> {
  const { news, words } = newsFor(lead, company, lead.exclusions);

  return news.length + words.length === 0 && !isThrowaway(author)
    ? []
    : [{ type: "lead.recheck", leadId: lead.id, news, ...(words.length > 0 && { words }) }];
}

export async function queueRechecks(
  scope: RecheckScope,
  { exceptId, found, readerId }: RecheckOptions = {},
): Promise<void> {
  const listed = await repositories.lead.listForRecheck(scope);
  const leads = listed.filter(
    ({ id, status }) => id !== exceptId && (id !== readerId || status !== LeadStatus.new),
  );
  const companies = await companiesOf(leads);

  await enqueueAll(
    leads.flatMap((lead) => {
      const { person: stored, topSignal } = lead;
      const person = found === undefined ? stored : accountAfterRead(found, stored);

      return recheckOf(lead, companies.get(lead.id), { person, topSignal });
    }),
    ONCE_SAVED,
  );
}

export async function queueRecheckSince(leadId: string, leftAt: Date): Promise<void> {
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
      ? recheckOf(before, isCompanyNew ? undefined : company, lead)
      : [];
  });

  await enqueueAll(rechecks, ONCE_SAVED);
}
