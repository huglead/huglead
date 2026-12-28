import type { BuyingEvent } from "@huglead/db";
import { readClaim, replaceClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";

const SEPARATOR = ",";

function claimKeyOf(campaignId: string): string {
  return `engine:owed-events:${campaignId}`;
}

async function rememberOwed(campaignId: string, events: readonly string[]): Promise<void> {
  const { missedForMs } = engineConstants.searchReplans;
  await replaceClaim(claimKeyOf(campaignId), missedForMs, events.join(SEPARATOR));
}

export async function owedEvents(campaignId: string): Promise<string[]> {
  return (await readClaim(claimKeyOf(campaignId)))?.split(SEPARATOR) ?? [];
}

export async function oweEvents(campaignId: string, events: readonly BuyingEvent[]): Promise<void> {
  const owed = await owedEvents(campaignId);
  await rememberOwed(campaignId, [...new Set([...owed, ...events])]);
}

export async function settleEvents(campaignId: string, events: readonly string[]): Promise<void> {
  const owed = await owedEvents(campaignId);
  await rememberOwed(
    campaignId,
    owed.filter((event) => !events.includes(event)),
  );
}
