import type { BuyingEvent, CampaignIds } from "@huglead/db";
import { readClaim, replaceClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";
import { reportFailure } from "./report-failure.js";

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

export async function settleEvents(ids: CampaignIds, events: readonly string[]): Promise<void> {
  if (events.length === 0) {
    return;
  }

  await reportFailure(
    "engine_owed_events",
    async () => {
      const owed = await owedEvents(ids.campaignId);
      await rememberOwed(
        ids.campaignId,
        owed.filter((event) => !events.includes(event)),
      );
    },
    { ...ids },
  );
}
