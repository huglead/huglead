import { repositories } from "@huglead/db";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import { draftingConstants } from "./constants.js";
import type { LeadDraft } from "./draft.js";
import { writeMessages, type WrittenMessages } from "./write-messages.js";

type PaidDraft =
  | { isFree: boolean; outcome: "written"; written: WrittenMessages }
  | { outcome: "already_paid" | "limit_reached" };

const { maxCostMicros, monthlyMaxMicros, operation } = draftingConstants.draft;

// Built from every template, because the tasks shrink once a part of the draft is saved.
function reservationOf({ lead, templates }: LeadDraft): string {
  const versions = templates.map(({ channel, version }) => `${channel}@${String(version)}`);
  const requestedAt = lead.draftRequestedAt?.getTime() ?? 0;

  return `draft:${lead.id}:${String(requestedAt)}:${versions.join("+")}`;
}

export async function payForDraft(draft: LeadDraft): Promise<PaidDraft> {
  const id = reservationOf(draft);
  const earlier = await repositories.providerUsage.findById(id);

  // A crash after paying leaves the reservation behind, so the same draft is never bought twice.
  if (earlier !== null && earlier.costMicros > 0) {
    return { outcome: "already_paid" };
  }

  const isReserved = await reserveMonthly({
    id,
    leadId: draft.lead.id,
    maxCostMicros,
    monthlyMaxMicros,
    operation,
    productId: draft.product.id,
    provider: "openrouter",
  });

  if (!isReserved) {
    return { outcome: "limit_reached" };
  }

  let spentMicros = 0;
  const written = await settledRead(id, "lead_draft_cost", async (recordUsage) =>
    writeMessages(draft, async (usage) => {
      spentMicros += usage.costMicros;
      await recordUsage(usage);
    }),
  );

  return { isFree: spentMicros === 0, outcome: "written", written };
}
