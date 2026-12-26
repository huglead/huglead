import { type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "./constants.js";
import { companiesOf } from "./enrichment/company.js";
import { leadCompanyOf, leadPositionOf, leadTitleOf } from "./lead-facts.js";
import { leadKeysOf } from "./lead-keys.js";

// Another Worker may save a person with a slightly older date than the moment it is stored.
const CLOCK_MARGIN_MS = time.ONE_MINUTE;

async function refreshKeysOf(load: () => Promise<LeadWithContext[]>): Promise<void> {
  const keysAt = new Date(Date.now() - CLOCK_MARGIN_MS);
  const leads = await load();
  const companies = await companiesOf(leads);

  await repositories.lead.saveKeys(
    leads.map((lead) => {
      const company = companies.get(lead.id);
      const shown = {
        company: leadCompanyOf(lead, company),
        contact: leadTitleOf(lead, company),
        position: leadPositionOf(lead),
      };

      return { id: lead.id, ...leadKeysOf(shown) };
    }),
    keysAt,
  );
}

export async function refreshLeadKeys(leadId: string): Promise<void> {
  await refreshKeysOf(async () => {
    const lead = await repositories.lead.findById(leadId);
    return lead === null ? [] : [lead];
  });
}

export async function refreshStaleLeadKeys(): Promise<void> {
  await refreshKeysOf(async () =>
    repositories.lead.listWithStaleKeys(engineConstants.staleLeadKeysPerTick),
  );
}
