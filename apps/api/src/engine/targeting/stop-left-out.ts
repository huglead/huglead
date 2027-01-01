import { type CampaignProduct, type LeadWithContext, repositories } from "@huglead/db";
import { companiesOf, judgedFactsOf } from "../enrichment/company.js";
import { withLinkedInNames } from "./employer.js";
import { isLeftOut } from "./mismatch.js";

const LEADS_PER_CHECK = 50;

export async function listLeftOut(
  leads: readonly LeadWithContext[],
  product: CampaignProduct,
): Promise<string[]> {
  const companies = await companiesOf(leads);
  const judging = await withLinkedInNames(product);

  return leads
    .filter((lead) => isLeftOut(judgedFactsOf(lead, companies.get(lead.id)), judging))
    .map(({ id }) => id);
}

export async function stopLeftOutLeads(product: CampaignProduct): Promise<void> {
  const { lead, sequenceLead } = repositories;
  const { campaignId, organizationId } = product;
  let afterId: string | undefined = "";

  while (afterId !== undefined) {
    const page = { afterId, campaignId, limit: LEADS_PER_CHECK };
    const listed: string[] = await sequenceLead.listOnStep(page);

    if (listed.length === 0) {
      return;
    }

    const leads = await lead.listByIds(listed, organizationId);
    await sequenceLead.stopLeads(await listLeftOut(leads, product), new Date());
    afterId = listed[LEADS_PER_CHECK - 1];
  }
}
