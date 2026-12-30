import { type NewsRequest, repositories } from "@huglead/db";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { isFeatureOn } from "../../lib/feature-flags.js";
import { engineConstants } from "../constants.js";
import { type PickedStory, pickStories } from "./pick-stories.js";
import { readNewsSearch } from "./questions.js";
import { askForNews } from "./search-news.js";
import { copyStoryPhotos } from "./story-photos.js";

const { dailyPlaces, photos } = engineConstants.contentNews;

async function findNews({
  organizationId,
  requestedAt,
}: NewsRequest): Promise<PickedStory[] | null> {
  const search = await readNewsSearch(organizationId);
  const places =
    search === null
      ? null
      : await claimPlaces([{ ...dailyPlaces, key: `content:news:${organizationId}` }], {
          id: requestedAt.toISOString(),
        });

  if (search === null || places === null) {
    return null;
  }

  const { product, questions } = search;
  const answers = await Promise.all(questions.map((question) => askForNews(question, product.id)));

  if (answers.every(({ isFree }) => isFree)) {
    await releasePlaces(places);
  }

  const lists = answers.flatMap(({ stories }) => (stories === null ? [] : [stories]));
  return lists.length === 0 ? null : pickStories(lists, product.url);
}

async function storeNews(request: NewsRequest, picked: readonly PickedStory[]): Promise<void> {
  const { organizationId } = request;
  const fetchedAt = new Date();
  const photoPendingUntil = new Date(fetchedAt.getTime() + photos.pendingMs);
  const fetched = { fetchedAt, organizationId };

  await repositories.newsStory.saveFetched(
    fetched,
    picked.map(({ photoUrl, ...story }) => ({
      ...story,
      photoPendingUntil: photoUrl === null ? null : photoPendingUntil,
    })),
  );
  await repositories.contentSettings.finishNews(request, fetchedAt);
  await copyStoryPhotos(await repositories.newsStory.listFetched(fetched), picked);
}

export async function fetchNews(request: NewsRequest, userId: string): Promise<void> {
  const settings = await repositories.contentSettings.findByOrganizationId(request.organizationId);

  if (settings?.newsRequestedAt?.getTime() !== request.requestedAt.getTime()) {
    return;
  }

  let isStored = false;

  try {
    const mayAsk = settings.isOn && (await isFeatureOn("free-content", userId));
    const picked = mayAsk ? await findNews(request) : null;

    if (picked !== null) {
      await storeNews(request, picked);
      isStored = true;
    }
  } finally {
    if (!isStored) {
      await repositories.contentSettings.failNews(request, new Date());
    }
  }
}
