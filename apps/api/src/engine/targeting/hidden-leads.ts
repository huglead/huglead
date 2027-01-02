import {
  type CampaignIds,
  type CampaignProduct,
  type LeadGrade,
  LeadStatus,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { enqueueAll } from "../enqueue.js";
import { companiesOf, employerOf, judgedFactsOf } from "../enrichment/company.js";
import { ownPosts } from "../grading/copied-posts.js";
import { isRuledOut, withLinkedInNames } from "./employer.js";
import { isExcluded, isExcludedEmployer, isSameExclusion } from "./exclusions.js";
import { isFitting } from "./mismatch.js";
import { candidatesOf, findProvenLead, leadIn, placeLead, provenLead } from "./place-lead.js";
import { unnamedExclusionsOf } from "./recheck.js";
import { findSettledProduct } from "./settle-targeting.js";
import { isThrowaway, wasNewAtPost } from "./throwaway.js";

const LEADS_PER_CHECK = 50;
const NOT_CONTACTED: readonly LeadStatus[] = [LeadStatus.new, LeadStatus.ready];

interface LateNews {
  news: readonly string[];
  words?: readonly string[];
}

type LateRead = LateNews | { before: LeadWithContext };

interface FoundPosts {
  campaignId: string;
  gradeIds: readonly string[];
}

async function fittingOf(
  leads: readonly LeadWithContext[],
  product: CampaignProduct,
): Promise<LeadWithContext[]> {
  const grades = await repositories.signalGrade.listByLeadIds(leads.map(({ id }) => id));
  const byLead = Map.groupBy(grades, ({ leadId }) => leadId);
  const here = leads.flatMap((lead) => {
    const linked = byLead.get(lead.id) ?? [];
    return leadIn(product.campaignId, provenLead(lead, linked), linked) ?? [];
  });
  const companies = await companiesOf(here);
  const fitting = new Set(
    here.flatMap((lead) =>
      isFitting(judgedFactsOf(lead, companies.get(lead.id)), product) ? [lead.id] : [],
    ),
  );

  return leads.filter(({ id }) => fitting.has(id));
}

async function hideAgain(leads: readonly LeadWithContext[]): Promise<void> {
  const { hidden, new: waiting } = LeadStatus;

  await Promise.all(
    leads.map((lead) =>
      repositories.lead.updateIfPlaceUnchanged(
        { ...lead, statuses: [waiting] },
        { status: hidden },
      ),
    ),
  );
}

async function moveBack(leads: readonly LeadWithContext[]): Promise<void> {
  const { hidden, new: waiting } = LeadStatus;
  const leadIds = leads.map(({ id }) => id);
  const moved = await repositories.lead.moveStatus(leadIds, { from: hidden, to: waiting });

  try {
    await enqueueAll(moved.map((leadId) => ({ type: "lead.enrich", leadId, keepsProfile: true })));
  } catch (err) {
    await hideAgain(leads.filter(({ id }) => moved.includes(id)));
    throw err;
  }
}

export async function releaseHiddenLeads(productId: string): Promise<void> {
  const { hidden, new: waiting } = LeadStatus;
  const leadIds = await repositories.lead.listIdsByStatus(productId, [hidden]);
  await repositories.lead.moveStatus(leadIds, { from: hidden, to: waiting });
}

async function checkLeads(
  ids: CampaignIds,
  status: LeadStatus,
  check: (leads: readonly LeadWithContext[], product: CampaignProduct) => Promise<void>,
): Promise<void> {
  let leads: LeadWithContext[];
  let afterId = "";

  do {
    leads = await repositories.lead.listNextByStatus({
      afterId,
      ...ids,
      limit: LEADS_PER_CHECK,
      status,
    });
    const product = await findSettledProduct(ids);

    if (product === null) {
      return;
    }

    await check(leads, await withLinkedInNames(product));
    afterId = leads.at(-1)?.id ?? afterId;
  } while (leads.length === LEADS_PER_CHECK);
}

export async function bringBackLeads(ids: CampaignIds): Promise<void> {
  await checkLeads(ids, LeadStatus.hidden, async (leads, product) =>
    moveBack(await fittingOf(leads, product)),
  );
}

async function fitsByEveryPost(
  lead: LeadWithContext,
  posts: readonly LeadGrade[],
  product: CampaignProduct,
): Promise<boolean> {
  const shown = posts.map(({ signal }) => ({ ...lead, id: signal.id, topSignal: signal }));
  const companies = await companiesOf(shown);

  return shown.every((each) =>
    isFitting({ ...judgedFactsOf(each, companies.get(each.id)), isThrowaway: false }, product),
  );
}

export async function takeBackThrowaway(
  leadId: string,
  { campaignId, gradeIds }: FoundPosts,
): Promise<boolean> {
  const { hidden, new: waiting } = LeadStatus;
  const lead = await repositories.lead.findById(leadId);

  if (lead?.status !== hidden || lead.campaignId !== campaignId || lead.person === null) {
    return false;
  }

  const { person, productId } = lead;
  const linked = ownPosts(lead, await repositories.signalGrade.listByLeadIds([leadId]));
  const posts = linked.filter((grade) => grade.campaignId === campaignId);
  const mayReturn =
    posts.some(({ signal }) => wasNewAtPost(person, signal)) &&
    posts.some(
      ({ id, signal }) => gradeIds.includes(id) && !isThrowaway({ person, topSignal: signal }),
    );
  const product = mayReturn ? await findSettledProduct({ campaignId, productId }) : null;

  if (product === null || !(await fitsByEveryPost(lead, posts, await withLinkedInNames(product)))) {
    return false;
  }

  const moved = await repositories.lead.moveStatus([leadId], { from: hidden, to: waiting });
  return moved.length > 0;
}

async function hideRuledOut(
  leads: readonly LeadWithContext[],
  product: CampaignProduct,
  from: LeadStatus,
): Promise<void> {
  const companies = await companiesOf(leads);
  const ruledOut = leads.filter((lead) =>
    isRuledOut(employerOf(lead, companies.get(lead.id)), product),
  );

  await repositories.lead.hideUnlessApproached(
    ruledOut.map(({ id }) => id),
    from,
  );
}

export async function hideRuledOutLeads(ids: CampaignIds): Promise<void> {
  for (const status of NOT_CONTACTED) {
    await checkLeads(ids, status, async (leads, product) => hideRuledOut(leads, product, status));
  }
}

async function newsOf(late: LateRead, exclusions: readonly string[]): Promise<Required<LateNews>> {
  if ("news" in late) {
    const { news, words = [] } = late;
    const stillIn = (listed: readonly string[]): string[] =>
      exclusions.filter((exclusion) => listed.some((other) => isSameExclusion(exclusion, other)));

    return { news: stillIn(news), words: stillIn(words) };
  }

  const { before } = late;
  const companies = await companiesOf([before]);

  return { news: unnamedExclusionsOf(before, companies.get(before.id), exclusions), words: [] };
}

async function isOutByNews(
  lead: LeadWithContext,
  exclusions: readonly string[],
  late: LateRead,
): Promise<boolean> {
  const { news, words } = await newsOf(late, exclusions);
  const companies = await companiesOf([lead]);
  const facts = judgedFactsOf(lead, companies.get(lead.id));

  return isExcluded(facts, news) || isExcludedEmployer(facts.employer, words);
}

export async function hideIfRuledOut(leadId: string, late: LateRead | null): Promise<void> {
  const lead = await findProvenLead(leadId);

  if (lead === null || !NOT_CONTACTED.includes(lead.status)) {
    return;
  }

  const { ready } = LeadStatus;
  const candidates = await candidatesOf(lead);

  for (const { product } of candidates) {
    await hideRuledOut([lead], product, lead.status);
  }

  const shown = candidates.find(({ place }) => place.campaignId === lead.campaignId);
  const isOut =
    shown !== undefined &&
    (isThrowaway(lead) ||
      (late !== null && (await isOutByNews(lead, shown.product.exclusions, late))));

  if (!isOut) {
    return;
  }

  if (candidates.length === 1 && shown.place.topSignalId === lead.topSignalId) {
    await repositories.lead.hideUnlessApproached([leadId], ready);
  } else if (await repositories.lead.takeBackUnlessApproached(leadId)) {
    await placeLead(leadId, { status: ready });
  }
}
