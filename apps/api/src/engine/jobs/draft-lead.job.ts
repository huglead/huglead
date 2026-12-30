import { type LeadWithContext, repositories } from "@huglead/db";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { reportMessage } from "../../lib/error-reporting.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { draftingConstants } from "../drafting/constants.js";
import { isDrafting, requestLeftOut } from "../drafting/draft-request.js";
import { hasNewerTemplate, prepareDraft, saveDraft } from "../drafting/draft.js";
import { payForDraft } from "../drafting/paid-draft.js";
import type { WrittenMessages } from "../drafting/write-messages.js";
import { enqueue } from "../enqueue.js";
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { reportFailure } from "../report-failure.js";
import { reportVendorFailure } from "../vendor-failure.js";

const { placeWaitSeconds, writerPlaceMs, writerPlaces } = draftingConstants;

async function openRequestOf(leadId: string): Promise<LeadWithContext | null> {
  const lead = await repositories.lead.findById(leadId);
  return lead !== null && isDrafting(lead) ? lead : null;
}

async function endRequest(lead: LeadWithContext, result: "done" | "failed"): Promise<void> {
  await repositories.lead.updateIfDraftUnchanged(
    lead,
    result === "done" ? { draftRequestedAt: null } : { draftFailedAt: new Date() },
  );
}

async function reportProblems({ failure, refused }: WrittenMessages, leadId: string) {
  if (failure !== null) {
    await reportVendorFailure(failure, "OPENROUTER_API_KEY", { leadId });
  } else if (Object.keys(refused).length > 0) {
    reportMessage("Lead messages were refused twice", "warning", { extra: { leadId, refused } });
  }
}

async function writeDraft(lead: LeadWithContext): Promise<UnfinishedJob | undefined> {
  const draft = await prepareDraft(lead);

  if (draft === null) {
    await endRequest(lead, "done");
    return undefined;
  }

  const paid = await payForDraft(draft);

  if (paid.outcome !== "written") {
    await endRequest(lead, "failed");
    return "no_message";
  }

  const { isFree, written } = paid;
  const { failure, messages } = written;

  if (isFree && failure?.retryable === true && !isBalanceRefusal(failure)) {
    throw failure;
  }

  await saveDraft(draft, written);
  await reportProblems(written, lead.id);

  if (draft.tasks.some(({ channel }) => messages[channel] === undefined)) {
    await endRequest(lead, "failed");
    return Object.keys(messages).length === 0 ? "no_message" : undefined;
  }

  if (await hasNewerTemplate(draft)) {
    await enqueue({ type: "lead.draft", leadId: lead.id });
  } else if (!(await requestLeftOut(lead))) {
    await endRequest(lead, "done");
  }

  return undefined;
}

export async function draftLeadJob({
  leadId,
  type,
}: EngineMessageOf<"lead.draft">): Promise<UnfinishedJob | undefined> {
  if ((await openRequestOf(leadId)) === null) {
    return undefined;
  }

  const places = await claimPlaces(
    [
      { count: 1, key: `engine:draft:${leadId}`, lifetimeMs: writerPlaceMs },
      { count: writerPlaces, key: "engine:writer", lifetimeMs: writerPlaceMs },
    ],
    { id: leadId },
  );

  if (places === null) {
    const delaySeconds = Math.ceil(placeWaitSeconds * (1 + Math.random()));
    await enqueue({ type, leadId }, { delaySeconds });
    return "waiting";
  }

  try {
    const lead = await openRequestOf(leadId);
    return lead === null ? undefined : await writeDraft(lead);
  } finally {
    await reportFailure("writer_place", () => releasePlaces(places), { leadId });
  }
}
