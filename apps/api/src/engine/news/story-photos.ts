import { ABORTED, markHandled, timeoutSignal, untilAborted } from "@huglead/async-utils";
import { type NewsStory, repositories } from "@huglead/db";
import { avatarMediaTypeExtensions } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { reportError } from "../../lib/error-reporting.js";
import { imageWidth } from "../../lib/web/image-width.js";
import { fetchPublicImage, type PublicImage } from "../../lib/web/public-fetch.js";
import { shrinkImage } from "../../lib/web/shrink-image.js";
import { storageService } from "../../services/storage.service.js";
import { chunksOf } from "../chunks.js";
import { engineConstants } from "../constants.js";
import { contentFolder } from "./cleanup.js";
import type { PickedStory } from "./pick-stories.js";

interface PendingPhoto extends Pick<NewsStory, "id" | "organizationId"> {
  photoUrl: string;
}

const { atOnce, minWidthPx, shrunkSidePx } = engineConstants.contentNews.photos;
const { maxBytes, timeoutMs } = engineConstants.pictures;

async function readPhoto(photoUrl: string): Promise<PublicImage | null> {
  try {
    const answer = await fetchPublicImage(photoUrl, { maxBytes, timeoutMs });
    return answer.ok ? answer.image : null;
  } catch {
    return null;
  }
}

async function fitPhoto(photo: Buffer): Promise<PublicImage | null> {
  return (await imageWidth(photo)) < minWidthPx ? null : shrinkImage(photo, shrunkSidePx);
}

async function copyPhoto({ organizationId, photoUrl }: PendingPhoto): Promise<string | null> {
  const deadline = timeoutSignal(timeoutMs);
  const photo = await readPhoto(photoUrl);
  const fitted =
    photo === null ? null : await untilAborted(markHandled(fitPhoto(photo.body)), deadline);

  if (fitted === ABORTED) {
    throw new Error("The photo of a story was not shrunk in time");
  }

  if (fitted === null) {
    return null;
  }

  const { body, mediaType } = fitted;
  const fileName = `${randomUUID()}.${avatarMediaTypeExtensions[mediaType]}`;
  const photoKey = `${contentFolder(organizationId)}/${fileName}`;
  await storageService.putPublicObject(photoKey, body, mediaType);

  return photoKey;
}

async function settlePhoto(photo: PendingPhoto): Promise<void> {
  const { id, organizationId } = photo;
  let photoKey: string | null = null;

  try {
    photoKey = await copyPhoto(photo);
  } catch (err) {
    reportError(err, { extra: { newsStoryId: id, organizationId, phase: "content_photo" } });
  }

  await repositories.newsStory.settlePhoto(id, photoKey);
}

export async function copyStoryPhotos(
  stored: readonly NewsStory[],
  picked: readonly PickedStory[],
): Promise<void> {
  const photoUrls = new Map(picked.map(({ photoUrl, url }) => [url, photoUrl]));
  const pending = stored.flatMap(({ id, organizationId, photoKey, url }) => {
    const photoUrl = photoUrls.get(url);
    return photoKey === null && photoUrl != null ? [{ id, organizationId, photoUrl }] : [];
  });

  for (const photos of chunksOf(pending, atOnce)) {
    await Promise.all(photos.map(settlePhoto));
  }
}
