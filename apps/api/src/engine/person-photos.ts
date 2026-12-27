import type { PersonPicture } from "@huglead/db";
import { publicImageUrl } from "../lib/web/public-image-url.js";
import { storageService } from "../services/storage.service.js";

export function photoFolder(personId: string): string {
  return `people/${personId}`;
}

export async function deleteEveryPhoto({ avatarUrl, id }: PersonPicture): Promise<void> {
  if (avatarUrl === null) {
    return;
  }

  const folder = photoFolder(id);

  if (!avatarUrl.startsWith(publicImageUrl(`${folder}/`))) {
    throw new Error("The person's picture is not stored under this CDN_URL, so it was not deleted");
  }

  await storageService.deletePublicFolder(folder);
}
