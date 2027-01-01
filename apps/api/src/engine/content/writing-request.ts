import { type ContentNetwork, type NewsStory, repositories } from "@huglead/db";
import { claimPlaces, type PlaceLimit, releasePlacesOf } from "../../lib/claim-places.js";
import { engineConstants } from "../constants.js";
import type { EngineMessageOf } from "../messages.js";
import { isMonthlyCapReached } from "../monthly-cap.js";

export interface WritingRequest {
  networks: readonly ContentNetwork[];
  postId: string;
  startedAt: Date;
}

const {
  article: { maxCostMicros: articleMaxCostMicros },
  dailyPlaces,
  monthlyMaxMicros,
  operation,
  savingMs,
  stalledAfterMs,
  versionMaxCostMicros,
} = engineConstants.contentWriting;

function placesOf(organizationId: string): PlaceLimit {
  return { ...dailyPlaces, key: `content:write:${organizationId}` };
}

export function writingRequestOf({
  networks,
  postId,
  startedAt,
}: EngineMessageOf<"content.write">): WritingRequest {
  return { networks, postId, startedAt: new Date(startedAt) };
}

export function writingIdOf({ networks, postId, startedAt }: WritingRequest): string {
  return [postId, ...networks, startedAt.toISOString()].join(":");
}

export function stalledBefore(now: Date): Date {
  return new Date(now.getTime() - stalledAfterMs);
}

export function writingTimeLeftMs(startedAt: Date): number {
  return startedAt.getTime() + stalledAfterMs - savingMs - Date.now();
}

export async function isWritingCapReached(
  organizationId: string,
  { networks }: Pick<WritingRequest, "networks">,
  { article }: Pick<NewsStory, "article">,
): Promise<boolean> {
  const readingCostMicros = article === null ? articleMaxCostMicros : 0;

  return isMonthlyCapReached(organizationId, {
    maxCostMicros: readingCostMicros + networks.length * versionMaxCostMicros,
    monthlyMaxMicros,
    operation,
  });
}

export async function takeWritingPlace(
  organizationId: string,
  request: WritingRequest,
): Promise<boolean> {
  const id = writingIdOf(request);
  return (await claimPlaces([placesOf(organizationId)], { id })) !== null;
}

export async function returnWritingPlace(
  organizationId: string,
  request: WritingRequest,
): Promise<void> {
  await releasePlacesOf(placesOf(organizationId), writingIdOf(request));
}

export async function giveUpWriting(message: EngineMessageOf<"content.write">): Promise<void> {
  const request = writingRequestOf(message);
  const post = await repositories.contentPost.findById(request.postId);

  if (post !== null) {
    await repositories.contentVersion.failWriting(request);
    await returnWritingPlace(post.organizationId, request);
  }
}
