import { type CampaignProduct, type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { LeadDraftState } from "@huglead/shared/dtos";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { findCampaignProduct } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import { isMonthlyCapReached } from "../monthly-cap.js";
import { draftingConstants } from "./constants.js";
import { type MessageTask, messageTasks } from "./draft.js";

type DraftMarks = Pick<LeadWithContext, "draftFailedAt" | "draftRequestedAt">;

export interface DueDraft {
  state: LeadDraftState | null;
  tasks: MessageTask[];
}

type DraftStart = "drafting" | "not_due" | "refused" | "started";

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
  product: CampaignProduct | null,
): Promise<DueDraft> {
  if (product === null || lead.status !== "ready") {
    return { state: null, tasks: [] };
  }

  const templates = await repositories.messageTemplate.listByCampaignId(product.campaignId);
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
): Promise<DraftStart> {
  const earlier = { draftFailedAt, draftRequestedAt };
  const request = { draftFailedAt: null, draftRequestedAt: new Date() };

  if (!(await repositories.lead.updateIfDraftUnchanged({ ...earlier, id: leadId }, request))) {
    return "drafting";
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
      return "refused";
    }

    try {
      await enqueue({ type: "lead.draft", leadId });
    } catch (err) {
      await releasePlaces(places);
      throw err;
    }

    return "started";
  } catch (err) {
    await repositories.lead.updateIfDraftUnchanged(requested, earlier);
    throw err;
  }
}

export async function requestDraft(
  lead: LeadWithContext,
  { isPreview = false, isRetry = false }: DraftRequestOptions = {},
): Promise<DraftStart> {
  const product = await findCampaignProduct(lead.productId, lead.campaignId);
  const { state, tasks } = await dueDraftOf(lead, product);

  if (state === "drafting") {
    return state;
  }

  const isDue = tasks.length > 0 && (state === null || (state === "failed" && isRetry));
  return isDue ? startDraft(lead, isPreview) : "not_due";
}

export async function requestLeftOut({
  draftFailedAt,
  draftRequestedAt,
  id,
}: LeadWithContext): Promise<boolean> {
  const lead = await repositories.lead.findById(id);
  const product = lead === null ? null : await findCampaignProduct(lead.productId, lead.campaignId);

  if (lead === null || (await dueDraftOf(lead, product)).tasks.length === 0) {
    return false;
  }

  await startDraft({ ...lead, draftFailedAt, draftRequestedAt }, false);
  return true;
}
