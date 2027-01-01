import {
  type CampaignIds,
  type CampaignProduct,
  LeadStatus,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { enqueueAll } from "../enqueue.js";
import {
  companiesOf,
  employerOf,
  judgedFactsOf,
  withoutGuessedPerson,
} from "../enrichment/company.js";
import { isRuledOut, withLinkedInNames } from "./employer.js";
import { isExcludedPerson } from "./exclusions.js";
import { isFitting } from "./mismatch.js";
import { candidatesOf, leadIn } from "./place-lead.js";
import { findSettledProduct } from "./settle-targeting.js";

const LEADS_PER_CHECK = 50;
const NOT_CONTACTED: readonly LeadStatus[] = [LeadStatus.new, LeadStatus.ready];

interface LateFacts {
  isProfileRead: boolean;
}

async function fittingOf(
  leads: readonly LeadWithContext[],
  product: CampaignProduct,
): Promise<LeadWithContext[]> {
  const grades = await repositories.signalGrade.listByLeadIds(leads.map(({ id }) => id));
  const byLead = Map.groupBy(grades, ({ leadId }) => leadId);
  const here = leads.flatMap(
    (lead) => leadIn(product.campaignId, lead, byLead.get(lead.id) ?? []) ?? [],
  );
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
    await enqueueAll(moved.map((leadId) => ({ type: "lead.enrich", leadId })));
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

export async function hideIfRuledOut(leadId: string, { isProfileRead }: LateFacts): Promise<void> {
  const lead = await repositories.lead.findById(leadId);

  if (lead === null || !NOT_CONTACTED.includes(lead.status)) {
    return;
  }

  const { person } = withoutGuessedPerson(lead);

  for (const { place, product } of await candidatesOf(lead)) {
    await hideRuledOut([lead], product, lead.status);

    if (
      isProfileRead &&
      place.campaignId === lead.campaignId &&
      isExcludedPerson(person, product.exclusions)
    ) {
      await repositories.lead.hideUnlessApproached([leadId], LeadStatus.ready);
    }
  }
}
