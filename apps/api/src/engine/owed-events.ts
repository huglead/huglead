import type { BuyingEvent } from "@huglead/db";
import { readClaim, replaceClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";

const SEPARATOR = ",";

function claimKeyOf(productId: string): string {
  return `engine:owed-events:${productId}`;
}

async function rememberOwed(productId: string, events: readonly string[]): Promise<void> {
  const { missedForMs } = engineConstants.searchReplans;
  await replaceClaim(claimKeyOf(productId), missedForMs, events.join(SEPARATOR));
}

export async function owedEvents(productId: string): Promise<string[]> {
  return (await readClaim(claimKeyOf(productId)))?.split(SEPARATOR) ?? [];
}

export async function oweEvents(productId: string, events: readonly BuyingEvent[]): Promise<void> {
  const owed = await owedEvents(productId);
  await rememberOwed(productId, [...new Set([...owed, ...events])]);
}

export async function settleEvents(productId: string, events: readonly string[]): Promise<void> {
  const owed = await owedEvents(productId);
  await rememberOwed(
    productId,
    owed.filter((event) => !events.includes(event)),
  );
}
