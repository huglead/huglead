import { isOnboarding, type Product, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { profileConstants } from "../profile/constants.js";
import { targetingSessionStart } from "./targeting-claims.js";
import { msUntilStill } from "./until-still.js";

type WaitingMessage = EngineMessageOf<
  "lead.enrich" | "rejection.changed" | "searches.extend" | "signals.grade"
>;

const { longestHoldMs, longestWaitMs, quietMs, resumeAfterMs } = engineConstants.targetingChanges;
const ROUND_PAUSE_MS = profileConstants.roundPauseSeconds * time.ONE_SECOND;

// A change opens its wait before it is stored, so a product loaded before this read is never
// half-edited when it returns null.
export async function openWaitOf(product: Product): Promise<string | null> {
  return isOnboarding(product) ? null : targetingSessionStart(product.id);
}

// The posts held in the same wait are graded first: a round started before that finds its searches
// unfinished and is used up for nothing. They come back once the product was quiet, or earlier.
function msUntilGraded({ updatedAt }: Product): number {
  return updatedAt.getTime() + quietMs + resumeAfterMs + ROUND_PAUSE_MS - Date.now();
}

function msToHold(product: Product, startedAt: string | null, { type }: WaitingMessage): number {
  return Math.max(
    startedAt === null ? 0 : msUntilStill(product, startedAt, longestWaitMs) + resumeAfterMs,
    type === "searches.extend" ? msUntilGraded(product) : 0,
  );
}

// "waiting" when the job went back into the queue, null when the product is gone. A job sits out
// every wait that is open when it returns, until its first one began longestHoldMs ago: somebody
// who keeps editing can't put it off without end.
export async function findProductAfterWait(
  productId: string,
  message: WaitingMessage,
): Promise<Product | "waiting" | null> {
  const product = await repositories.product.findById(productId);
  const startedAt = product === null ? null : await openWaitOf(product);
  const { waitedFor = startedAt } = message;

  if (
    product === null ||
    waitedFor === null ||
    Date.now() - Date.parse(waitedFor) >= longestHoldMs
  ) {
    return product;
  }

  const holdMs = msToHold(product, startedAt, message);

  if (holdMs === 0) {
    return product;
  }

  await enqueue({ ...message, waitedFor }, { delaySeconds: Math.ceil(holdMs / time.ONE_SECOND) });

  return "waiting";
}
