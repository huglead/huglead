import {
  type CampaignIds,
  type CampaignProduct,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { companiesOf, judgedFactsOf } from "../enrichment/company.js";
import { withLinkedInNames } from "./employer.js";
import { isLeftOut } from "./mismatch.js";
import { findSettledProduct } from "./settle-targeting.js";

const LEADS_PER_CHECK = 50;

export async function stopLeftOut(
  leads: readonly LeadWithContext[],
  product: CampaignProduct,
): Promise<boolean> {
  const companies = await companiesOf(leads);
  const judging = await withLinkedInNames(product);
  const leftOut = leads.filter((lead) =>
    isLeftOut(judgedFactsOf(lead, companies.get(lead.id)), judging),
  );

  if (leftOut.length === 0) {
    return false;
  }

  await repositories.sequenceLead.stopLeads(
    leftOut.map(({ id }) => id),
    new Date(),
  );

  return true;
}

export async function stopLeftOutLeads(ids: CampaignIds): Promise<void> {
  let listed: string[];
  let afterId = "";

  do {
    listed = await repositories.sequenceLead.listOnStep({
      afterId,
      campaignId: ids.campaignId,
      limit: LEADS_PER_CHECK,
    });
    const product = listed.length === 0 ? null : await findSettledProduct(ids);

    if (product === null) {
      return;
    }

    await stopLeftOut(await repositories.lead.listByIds(listed, product.organizationId), product);
    afterId = listed.at(-1) ?? afterId;
  } while (listed.length === LEADS_PER_CHECK);
}
