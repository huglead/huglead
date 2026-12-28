import {
  type CampaignIds,
  type CampaignProduct,
  LeadStatus,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { enqueueAll } from "../enqueue.js";
import { companiesOf } from "../enrichment/company.js";
import { isFitting } from "./mismatch.js";
import { leadIn } from "./place-lead.js";
import { findSettledProduct } from "./settle-targeting.js";

const LEADS_PER_CHECK = 50;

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
    here.flatMap(({ id, person }) =>
      isFitting({ company: companies.get(id), person }, product) ? [id] : [],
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

export async function bringBackLeads(ids: CampaignIds): Promise<void> {
  let leads: LeadWithContext[];
  let afterId = "";

  do {
    leads = await repositories.lead.listNextByStatus({
      afterId,
      ...ids,
      limit: LEADS_PER_CHECK,
      status: LeadStatus.hidden,
    });
    const product = await findSettledProduct(ids);

    if (product === null) {
      return;
    }

    await moveBack(await fittingOf(leads, product));
    afterId = leads.at(-1)?.id ?? afterId;
  } while (leads.length === LEADS_PER_CHECK);
}
