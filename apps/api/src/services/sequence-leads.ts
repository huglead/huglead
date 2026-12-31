import { repositories } from "@huglead/db";
import type { TemplateVariable } from "@huglead/shared/constants";
import type { SequenceLeadsDto } from "@huglead/shared/dtos";
import { draftingConstants } from "../engine/drafting/constants.js";
import { senderNameOf } from "../engine/drafting/own-template.js";
import {
  knownCounts,
  plainValue,
  type TemplateValues,
  templateValuesOf,
} from "../engine/drafting/template-values.js";
import { shownCompaniesOf } from "../engine/lead-facts.js";

function longestValues(leads: readonly TemplateValues[]): Omit<TemplateValues, "sender_name"> {
  const longest = (variable: TemplateVariable): string | null =>
    leads
      .map((values) => values[variable])
      .reduce((one, other) => ((other?.length ?? 0) > (one?.length ?? 0) ? other : one), null);

  return {
    first_name: longest("first_name"),
    last_name: longest("last_name"),
    company: longest("company"),
    job_title: longest("job_title"),
  };
}

export async function sequenceLeadsOf(
  organizationId: string,
  campaignId: string,
): Promise<SequenceLeadsDto> {
  const [leads, senderName] = await Promise.all([
    repositories.lead.listUnsent({ campaignId, limit: draftingConstants.checkedLeads }),
    senderNameOf(organizationId),
  ]);
  const companies = await shownCompaniesOf(leads);
  const values = leads.map((lead) => templateValuesOf(lead, companies.get(lead.id), senderName));

  return {
    best: values[0] ?? null,
    checkedLeads: values.length,
    knownFor: knownCounts(values),
    longest: { ...longestValues(values), sender_name: plainValue(senderName) },
    senderName: plainValue(senderName),
  };
}
