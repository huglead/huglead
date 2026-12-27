import { type LeadWithContext, type Product, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { LeadDraftState } from "@huglead/shared/dtos";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { enqueue } from "../enqueue.js";
import { isMonthlyCapReached } from "../monthly-cap.js";
import { draftingConstants } from "./constants.js";
import { type MessageTask, messageTasks } from "./draft.js";

type DraftMarks = Pick<LeadWithContext, "draftFailedAt" | "draftRequestedAt">;

export interface DueDraft {
  state: LeadDraftState | null;
  tasks: MessageTask[];
}

interface DraftRequestOptions {
  isPreview?: boolean;
  isRetry?: boolean;
}

const { draft, writerPlaceMs } = draftingConstants;

export function isRecentlyRequested({
  draftRequestedAt,
}: Pick<DraftMarks, "draftRequestedAt">): boolean {
  return draftRequestedAt !== null && draftRequestedAt.getTime() > Date.now() - writerPlaceMs;
}

export function isDrafting(marks: DraftMarks): boolean {
  return marks.draftFailedAt === null && isRecentlyRequested(marks);
}

export async function dueDraftOf(
  lead: LeadWithContext,
  product: Product | null,
): Promise<DueDraft> {
  if (product === null || lead.status !== "ready") {
    return { state: null, tasks: [] };
  }

  const templates = await repositories.messageTemplate.listByProductId(product.id);
  const tasks = messageTasks(lead, product, templates);

  if (tasks.length === 0) {
    return { state: null, tasks };
  }

  if (isDrafting(lead)) {
    return { state: "drafting", tasks };
  }

  if (await isMonthlyCapReached(lead.organizationId, draft)) {
    return { state: "limit_reached", tasks };
  }

  const { draftRequestedAt } = lead;
  const isUntried =
    draftRequestedAt === null || templates.some(({ updatedAt }) => updatedAt > draftRequestedAt);

  return { state: isUntried ? null : "failed", tasks };
}

async function startDraft(
  { draftFailedAt, draftRequestedAt, id: leadId }: LeadWithContext,
  isPreview: boolean,
): Promise<boolean> {
  const earlier = { draftFailedAt, draftRequestedAt };
  const request = { draftFailedAt: null, draftRequestedAt: new Date() };

  if (!(await repositories.lead.updateIfDraftUnchanged({ ...earlier, id: leadId }, request))) {
    return true;
  }

  const requested = { ...request, id: leadId };

  try {
    const count = isPreview ? draft.previewStartsPerDay : draft.startsPerDay;
    const places = await claimPlaces(
      [{ count, key: `engine:lead-draft:${leadId}`, lifetimeMs: time.ONE_DAY }],
      { id: leadId },
    );

    if (places === null) {
      await repositories.lead.updateIfDraftUnchanged(
        requested,
        isPreview ? earlier : { draftFailedAt: new Date() },
      );
      return false;
    }

    try {
      await enqueue({ type: "lead.draft", leadId });
    } catch (err) {
      await releasePlaces(places);
      throw err;
    }

    return true;
  } catch (err) {
    await repositories.lead.updateIfDraftUnchanged(requested, earlier);
    throw err;
  }
}

/** Answers false when the lead needs a draft and has no start left today. */
export async function requestDraft(
  lead: LeadWithContext,
  { isPreview = false, isRetry = false }: DraftRequestOptions = {},
): Promise<boolean> {
  const product = await repositories.product.findById(lead.productId);
  const { state, tasks } = await dueDraftOf(lead, product);

  const isDue = tasks.length > 0 && (state === null || (state === "failed" && isRetry));
  return isDue ? startDraft(lead, isPreview) : true;
}

/**
 * Goes on with what a finished draft left out: a lead that was changed while its messages were
 * written can have refused them, or need one more. Answers false when nothing is left to write.
 */
export async function requestLeftOut({
  draftFailedAt,
  draftRequestedAt,
  id,
}: LeadWithContext): Promise<boolean> {
  const lead = await repositories.lead.findById(id);
  const product = lead === null ? null : await repositories.product.findById(lead.productId);

  if (lead === null || (await dueDraftOf(lead, product)).tasks.length === 0) {
    return false;
  }

  // The request takes the place of the finished one, so the panel keeps waiting for the message.
  await startDraft({ ...lead, draftFailedAt, draftRequestedAt }, false);
  return true;
}
