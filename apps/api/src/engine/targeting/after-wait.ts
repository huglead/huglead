import {
  type CampaignIds,
  type CampaignProduct,
  isOnboarding,
  type LeadWithContext,
  type Product,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { profileConstants } from "../profile/constants.js";
import { targetingSessionStart } from "./targeting-claims.js";
import { msUntilStill } from "./until-still.js";

type WaitingMessage = EngineMessageOf<
  "lead.enrich" | "lead.recheck" | "rejection.changed" | "searches.extend" | "signals.grade"
>;

const { longestHoldMs, longestWaitMs, quietMs, resumeAfterMs } = engineConstants.targetingChanges;
const ROUND_PAUSE_MS = profileConstants.roundPauseSeconds * time.ONE_SECOND;

export async function openWaitOf(product: CampaignProduct): Promise<string | null> {
  return isOnboarding(product) ? null : targetingSessionStart(product.campaignId);
}

function msUntilGraded({ updatedAt }: Product): number {
  return updatedAt.getTime() + quietMs + resumeAfterMs + ROUND_PAUSE_MS - Date.now();
}

function msToHold(product: Product, startedAt: string | null, { type }: WaitingMessage): number {
  return Math.max(
    startedAt === null ? 0 : msUntilStill(product, startedAt, longestWaitMs) + resumeAfterMs,
    type === "searches.extend" ? msUntilGraded(product) : 0,
  );
}

export async function findProductAfterWait(
  { campaignId, productId }: CampaignIds,
  message: WaitingMessage,
  gradedIn: readonly string[] = [],
): Promise<CampaignProduct | "waiting" | null> {
  const product = await findCampaignProduct(productId, campaignId);

  if (product === null) {
    return null;
  }

  const others = await Promise.all(
    [...new Set(gradedIn)]
      .filter((id) => id !== campaignId)
      .map(async (id) => findCampaignProduct(productId, id)),
  );
  const changes = await Promise.all(
    [product, ...others.filter((other) => other !== null)].map(async (changed) => ({
      changed,
      startedAt: await openWaitOf(changed),
    })),
  );
  const lastStartedAt = changes
    .flatMap(({ startedAt }) => startedAt ?? [])
    .toSorted()
    .at(-1);
  const { waitedFor = lastStartedAt } = message;

  if (waitedFor === undefined || Date.now() - Date.parse(waitedFor) >= longestHoldMs) {
    return product;
  }

  const holdMs = Math.max(
    ...changes.map(({ changed, startedAt }) => msToHold(changed, startedAt, message)),
  );

  if (holdMs === 0) {
    return product;
  }

  await enqueue({ ...message, waitedFor }, { delaySeconds: Math.ceil(holdMs / time.ONE_SECOND) });

  return "waiting";
}

export async function findLeadProductAfterWait(
  lead: LeadWithContext,
  message: EngineMessageOf<"lead.enrich" | "lead.recheck">,
): Promise<CampaignProduct | "waiting" | null> {
  const grades = await repositories.signalGrade.listByLeadIds([lead.id]);

  return findProductAfterWait(
    lead,
    message,
    grades.map(({ campaignId }) => campaignId),
  );
}
