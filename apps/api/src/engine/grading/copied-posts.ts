import {
  type Lead,
  type LeadText,
  type LeadWithContext,
  repositories,
  type Signal,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { textTerms } from "../fingerprint.js";
import { personKey } from "../person.js";
import { reportFailure } from "../report-failure.js";
import { isPost } from "./lead-score.js";

const MIN_TERMS = 20;
const TURN_MS = time.ONE_MINUTE;
const TURN_WAIT_MS = time.ONE_SECOND;
const TURN_TRIES = TURN_MS / TURN_WAIT_MS + 1;

export function postKeyOf(post: Pick<LeadText, "kind" | "source" | "text">): string | null {
  const terms = isPost(post) ? textTerms(post.text) : [];
  return terms.length < MIN_TERMS ? null : `${post.source} ${terms.join(" ")}`;
}

export function isCopiedPost(
  { signal }: SignalGradeWithSignal,
  lead: Pick<Lead, "personKey">,
  linked: readonly SignalGradeWithSignal[],
): boolean {
  const author = personKey(signal);
  const key = postKeyOf(signal);

  return (
    key !== null &&
    author !== lead.personKey &&
    linked.some((other) => personKey(other.signal) !== author && postKeyOf(other.signal) === key)
  );
}

export function ownPosts<T extends SignalGradeWithSignal>(
  lead: Pick<Lead, "personKey">,
  linked: readonly T[],
): T[] {
  return linked.filter((grade) => !isCopiedPost(grade, lead, linked));
}

export function ownSignals(
  lead: Pick<LeadWithContext, "personKey" | "topSignal">,
  linked: readonly SignalGradeWithSignal[],
): Signal[] {
  const { topSignal } = lead;
  const shown = topSignal === null ? [] : [topSignal];

  return [...shown, ...ownPosts(lead, linked).map(({ signal }) => signal)];
}

export async function leadsByPost(productId: string, now: Date): Promise<Map<string, LeadText>> {
  const stored = await repositories.lead.listPostTexts({
    foundSince: new Date(now.getTime() - engineConstants.signalMaxAgeMs),
    productId,
  });

  return new Map(
    stored.toReversed().flatMap((lead) => {
      const key = postKeyOf(lead);
      return key === null ? [] : [[key, lead]];
    }),
  );
}

export async function inTurnOf<T>(productId: string, run: () => Promise<T>): Promise<T> {
  const key = `engine:posted-leads:${productId}`;
  const value = randomUUID();
  let isClaimed = await claimOnce(key, TURN_MS, value);

  for (let attempt = 1; attempt <= TURN_TRIES && !isClaimed; attempt += 1) {
    await setTimeout(TURN_WAIT_MS);
    isClaimed = await claimOnce(key, TURN_MS, value);
  }

  try {
    return await run();
  } finally {
    await reportFailure("posted_leads_turn", () => releaseClaim(key, value), { productId });
  }
}
