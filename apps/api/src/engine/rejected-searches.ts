import { claimOnce, readClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";

interface RejectedSearch {
  campaignId: string;
  droppedAt: Date;
  queryId: string;
}

function claimKeyOf({ campaignId, droppedAt, queryId }: RejectedSearch): string {
  return `engine:rejected-search:${campaignId}:${queryId}:${droppedAt.toISOString()}`;
}

export async function rememberRejected(search: RejectedSearch): Promise<void> {
  await claimOnce(claimKeyOf(search), engineConstants.rejectedSearches.undoableForMs);
}

export async function wasDroppedForRejections(search: RejectedSearch): Promise<boolean> {
  return (await readClaim(claimKeyOf(search))) !== null;
}
