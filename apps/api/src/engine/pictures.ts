import { ABORTED, markHandled, timeoutSignal, untilAborted } from "@huglead/async-utils";
import { type Person, type PersonPicture, repositories } from "@huglead/db";
import { reportError, reportMessage } from "../lib/error-reporting.js";
import { fetchPublicImage, type PublicImage } from "../lib/web/public-fetch.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";
import { shrinkImage } from "../lib/web/shrink-image.js";
import { PublicImages } from "../services/public-images.service.js";
import { storageService } from "../services/storage.service.js";
import { engineConstants } from "./constants.js";
import { photoFolder } from "./person-photos.js";

interface CopiedPicture {
  images: PublicImages;
  owner: Record<string, string>;
  save: (url: string) => Promise<boolean>;
  sourceUrl: string;
  timeoutMs: number;
}

const { maxBytes, maxStoredBytes, shrunkSidePx } = engineConstants.pictures;

const DEFAULT_PICTURES = [
  /redditstatic\.com\/avatars\//,
  /default_profile_images/,
  /static\.licdn\.com\//,
  /\/ghosts?[/_-]/,
];

export function isDefaultPicture(url: string): boolean {
  return DEFAULT_PICTURES.some((pattern) => pattern.test(url));
}

function realPictures(urls: ReadonlyArray<string | null | undefined>): string[] {
  return urls.flatMap((url) => (url == null || isDefaultPicture(url) ? [] : url));
}

function photosOf(personId: string): PublicImages {
  return new PublicImages(storageService, {
    path: photoFolder(personId),
    deleteReport: { phase: "person_photo_delete", personId },
  });
}

async function smallEnough(image: PublicImage, deadline: AbortSignal): Promise<PublicImage> {
  if (image.body.byteLength <= maxStoredBytes) {
    return image;
  }

  const shrunk = await untilAborted(markHandled(shrinkImage(image.body, shrunkSidePx)), deadline);

  if (shrunk === ABORTED) {
    throw new Error("The picture was not shrunk in time");
  }

  return shrunk;
}

async function copyPicture({
  images,
  owner,
  save,
  sourceUrl,
  timeoutMs,
}: CopiedPicture): Promise<boolean> {
  const deadline = timeoutSignal(timeoutMs);
  const fetched = await fetchPublicImage(sourceUrl, { maxBytes, timeoutMs });

  if (!fetched.ok) {
    reportMessage("A picture was not copied", "warning", {
      extra: { ...owner, reason: fetched.reason },
    });
    return false;
  }

  const { body, mediaType } = await smallEnough(fetched.image, deadline);
  const key = images.newKey(mediaType);
  let isSaved = false;

  try {
    await storageService.putPublicObject(key, body, mediaType);
    isSaved = await save(publicImageUrl(key));
  } finally {
    if (!isSaved) {
      await images.bestEffortDelete(key);
    }
  }

  return isSaved;
}

async function tryToCopy(picture: CopiedPicture, isLastTry = false): Promise<boolean> {
  try {
    return await copyPicture(picture);
  } catch (err) {
    if (!isLastTry) {
      return tryToCopy(picture, true);
    }

    reportError(err, { extra: { ...picture.owner, phase: "copy_picture" } });
    return false;
  }
}

async function copyFirst(
  sourceUrls: readonly string[],
  picture: Omit<CopiedPicture, "sourceUrl">,
): Promise<boolean> {
  for (const sourceUrl of new Set(sourceUrls)) {
    if (await tryToCopy({ ...picture, sourceUrl })) {
      return true;
    }
  }

  return false;
}

export async function copyPhoto(
  person: Person,
  sourceUrls: ReadonlyArray<string | null | undefined>,
  timeoutMs: number,
): Promise<void> {
  const { avatarUrl: replaced, id: personId } = person;
  const isCopied = await copyFirst(realPictures(sourceUrls), {
    images: photosOf(personId),
    owner: { personId },
    save: async (avatarUrl) => repositories.person.replaceAvatar(personId, { avatarUrl, replaced }),
    timeoutMs,
  });

  if (isCopied) {
    await deletePhoto(person);
  }
}

async function deletePhoto({ avatarUrl, id }: PersonPicture): Promise<void> {
  const images = photosOf(id);
  const key = images.keyOf(avatarUrl ?? "");

  if (key !== null) {
    await images.bestEffortDelete(key);
  }
}

export async function copyLogo(
  companyId: string | null,
  sourceUrls: ReadonlyArray<string | null>,
  timeoutMs: number,
): Promise<void> {
  const logoUrls = realPictures(sourceUrls);

  if (companyId === null || logoUrls.length === 0) {
    return;
  }

  const company = await repositories.company.findById(companyId);

  if (company?.logoUrl !== null) {
    return;
  }

  await copyFirst(logoUrls, {
    images: new PublicImages(storageService, {
      path: `companies/${companyId}`,
      deleteReport: { phase: "company_logo_delete", companyId },
    }),
    owner: { companyId },
    save: async (logoUrl) => repositories.company.setLogoIfNone(companyId, logoUrl),
    timeoutMs,
  });
}
