import { type Person, type PersonPicture, repositories } from "@huglead/db";
import { reportError, reportMessage } from "../lib/error-reporting.js";
import { fetchPublicImage } from "../lib/web/public-fetch.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";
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

const DEFAULT_PICTURES = [
  /redditstatic\.com\/avatars\//,
  /default_profile_images/,
  /static\.licdn\.com\//,
  /\/ghosts?[/_-]/,
];

export function isDefaultPicture(url: string): boolean {
  return DEFAULT_PICTURES.some((pattern) => pattern.test(url));
}

function photosOf(personId: string): PublicImages {
  return new PublicImages(storageService, {
    path: photoFolder(personId),
    deleteReport: { phase: "person_photo_delete", personId },
  });
}

async function copyPicture({
  images,
  owner,
  save,
  sourceUrl,
  timeoutMs,
}: CopiedPicture): Promise<boolean> {
  const { maxBytes } = engineConstants.pictures;
  const fetched = await fetchPublicImage(sourceUrl, { maxBytes, timeoutMs });

  if (!fetched.ok) {
    reportMessage("A picture was not copied", "warning", {
      extra: { ...owner, reason: fetched.reason },
    });
    return false;
  }

  const { body, mediaType } = fetched.image;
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

async function tryToCopy(picture: CopiedPicture): Promise<boolean> {
  try {
    return await copyPicture(picture);
  } catch (err) {
    reportError(err, { extra: { ...picture.owner, phase: "copy_picture" } });
    return false;
  }
}

export async function copyPhoto(
  person: Person,
  sourceUrls: ReadonlyArray<string | null | undefined>,
  timeoutMs: number,
): Promise<void> {
  const sourceUrl = sourceUrls.find((url) => url != null && !isDefaultPicture(url));

  if (sourceUrl == null) {
    return;
  }

  const { avatarUrl: replaced, id: personId } = person;
  const isCopied = await tryToCopy({
    images: photosOf(personId),
    owner: { personId },
    save: async (avatarUrl) => repositories.person.replaceAvatar(personId, { avatarUrl, replaced }),
    sourceUrl,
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

/** Keeps the first address that can be stored, for a company that has no logo yet. */
export async function copyLogo(
  companyId: string | null,
  sourceUrls: ReadonlyArray<string | null>,
  timeoutMs: number,
): Promise<void> {
  const logoUrls = sourceUrls.flatMap((url) => (url === null || isDefaultPicture(url) ? [] : url));

  if (companyId === null || logoUrls.length === 0) {
    return;
  }

  const company = await repositories.company.findById(companyId);

  if (company?.logoUrl !== null) {
    return;
  }

  const images = new PublicImages(storageService, {
    path: `companies/${companyId}`,
    deleteReport: { phase: "company_logo_delete", companyId },
  });

  for (const sourceUrl of logoUrls) {
    const isCopied = await tryToCopy({
      images,
      owner: { companyId },
      save: async (logoUrl) => repositories.company.setLogoIfNone(companyId, logoUrl),
      sourceUrl,
      timeoutMs,
    });

    if (isCopied) {
      return;
    }
  }
}
