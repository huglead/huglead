import { repositories } from "@huglead/db";
import { avatarLimits, errors, httpStatus, time } from "@huglead/shared/constants";
import type { AvatarPresignBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { reportError } from "../lib/error-reporting.js";
import { fetchPublicImage } from "../lib/web/public-fetch.js";
import { publicImagePrefix, publicImageUrl } from "../lib/web/public-image-url.js";
import { type PresignedImage, PublicImages } from "./public-images.service.js";
import { storageService, type StorageService } from "./storage.service.js";

export interface PresignAvatarInput {
  userId: string;
  request: AvatarPresignBody;
}

const REPLACE_TRIES = 10;

interface StoredImage {
  image: string | null;
}

async function replaceImage(
  userId: string,
  found: StoredImage | null,
  newImage: string | null,
): Promise<string | null> {
  let user = found;

  for (let attempt = 0; attempt < REPLACE_TRIES; attempt += 1) {
    if (user === null) {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    if (await repositories.user.replaceImage(userId, user.image, newImage)) {
      return user.image;
    }

    user = await repositories.user.findById(userId);
  }

  throw new Error(`The image of user ${userId} kept changing`);
}

export class AvatarService {
  public readonly cdnPrefix = publicImagePrefix();

  public constructor(private readonly storage: StorageService) {}

  public async presign(input: PresignAvatarInput): Promise<PresignedImage> {
    return this.imagesOf(input.userId).presign(input.request);
  }

  public async confirm(userId: string, publicUrl: string): Promise<string> {
    const images = this.imagesOf(userId);
    const key = images.requireKeyOf(publicUrl);

    const [user] = await Promise.all([
      repositories.user.findById(userId),
      images.assertUploaded(key),
    ]);

    const replaced = await replaceImage(userId, user, publicUrl);
    const previousKey = replaced === null ? null : images.keyOf(replaced);

    if (previousKey && previousKey !== key) {
      await images.bestEffortDelete(previousKey);
    }

    return publicUrl;
  }

  public async storeFromExternalUrl(userId: string, sourceUrl: string): Promise<string | null> {
    if (sourceUrl.startsWith(this.cdnPrefix)) {
      return null;
    }

    try {
      return await this.storeFetchedAvatar(userId, sourceUrl);
    } catch (err) {
      reportError(err, {
        extra: {
          stage: "avatar-store-external",
          sourceUrl,
        },
      });

      return null;
    }
  }

  private async storeFetchedAvatar(userId: string, sourceUrl: string): Promise<string | null> {
    const fetched = await fetchPublicImage(sourceUrl, {
      maxBytes: avatarLimits.MAX_BYTES,
      timeoutMs: time.TEN_SECONDS,
    });

    if (!fetched.ok) {
      return null;
    }

    const { body, mediaType } = fetched.image;
    const key = this.imagesOf(userId).newKey(mediaType);

    await this.storage.putPublicObject(key, body, mediaType);

    const publicUrl = publicImageUrl(key);
    await repositories.user.updateImage(userId, publicUrl);

    return publicUrl;
  }

  public async remove(userId: string): Promise<void> {
    const images = this.imagesOf(userId);
    const replaced = await replaceImage(userId, await repositories.user.findById(userId), null);
    const key = replaced === null ? null : images.keyOf(replaced);

    if (key) {
      await images.bestEffortDelete(key);
    }
  }

  private imagesOf(userId: string): PublicImages {
    return new PublicImages(this.storage, {
      path: `avatars/${userId}`,
      deleteReport: { stage: "avatar-delete-object", userId },
    });
  }
}

export const avatarService = new AvatarService(storageService);
