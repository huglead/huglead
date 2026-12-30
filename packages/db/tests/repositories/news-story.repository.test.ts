import { describe, expect, it } from "vitest";
import {
  type NewsStoryCreate,
  NewsStoryRepository,
} from "../../src/repositories/news-story.repository.js";
import { seedOrganization, seedPost, seedStory } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const MORNING = new Date("2026-06-01T07:00:00.000Z");
const EVENING = new Date("2026-06-01T17:00:00.000Z");
const PENDING_UNTIL = new Date("2026-06-01T17:00:30.000Z");

function stories(): NewsStoryRepository {
  return new NewsStoryRepository(d1.client);
}

function story(name: string, data: Partial<NewsStoryCreate> = {}): NewsStoryCreate {
  return {
    photoPendingUntil: null,
    publishedAt: MORNING,
    publisher: "The Ledger",
    summary: `About "${name}"`,
    title: name,
    url: `https://ledger.example/${name}`,
    vendorStoryId: `story_${name}`,
    ...data,
  };
}

async function shownTitles(organizationId: string, fetchedAt: Date): Promise<string[]> {
  const shown = await stories().listFetched({ fetchedAt, organizationId });
  return shown.map(({ title }) => title);
}

describe("NewsStoryRepository on D1", () => {
  it("lists one fetch of one organization in its order", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedOrganization(d1.client, "t_2");
    const morning = { fetchedAt: MORNING, organizationId: "t_1" };
    await stories().saveFetched(morning, [story("b"), story("a")]);
    await stories().saveFetched({ ...morning, organizationId: "t_2" }, [story("a")]);

    await expect(shownTitles("t_1", MORNING)).resolves.toEqual(["b", "a"]);
    await expect(shownTitles("t_2", MORNING)).resolves.toEqual(["a"]);
    await expect(shownTitles("t_1", EVENING)).resolves.toEqual([]);
    await expect(stories().listFetched(morning)).resolves.toMatchObject([
      {
        ...story("b"),
        organizationId: "t_1",
        photoKey: null,
        article: null,
        rank: 1,
        fetchedAt: MORNING,
      },
      { rank: 2 },
    ]);
  });

  it("updates a story found again and keeps its photo, and waits for one only when it has none", async () => {
    await seedOrganization(d1.client, "t_1");
    const morning = { fetchedAt: MORNING, organizationId: "t_1" };
    const evening = { fetchedAt: EVENING, organizationId: "t_1" };
    await stories().saveFetched(morning, [story("a"), story("b"), story("old")]);
    const [first] = await stories().listFetched(morning);
    await stories().settlePhoto(first?.id ?? "", "content/t_1/a.webp");

    await stories().saveFetched(evening, [
      story("b", { photoPendingUntil: PENDING_UNTIL }),
      story("a", { photoPendingUntil: PENDING_UNTIL, summary: "Rewritten" }),
    ]);

    await expect(stories().listFetched(evening)).resolves.toMatchObject([
      { title: "b", photoKey: null, photoPendingUntil: PENDING_UNTIL },
      {
        id: first?.id,
        title: "a",
        summary: "Rewritten",
        photoKey: "content/t_1/a.webp",
        photoPendingUntil: null,
      },
    ]);
    await expect(shownTitles("t_1", MORNING)).resolves.toEqual(["old"]);
  });

  it("stops waiting for a photo that didn't come", async () => {
    await seedOrganization(d1.client, "t_1");
    const fetched = { fetchedAt: EVENING, organizationId: "t_1" };
    await stories().saveFetched(fetched, [story("a", { photoPendingUntil: PENDING_UNTIL })]);
    const [pending] = await stories().listFetched(fetched);

    await stories().settlePhoto(pending?.id ?? "", null);

    await expect(stories().listFetched(fetched)).resolves.toMatchObject([
      { photoKey: null, photoPendingUntil: null },
    ]);
  });

  it("lists the oldest stories before a time and deletes the ones it is given", async () => {
    await seedOrganization(d1.client, "t_1");
    await stories().saveFetched({ fetchedAt: EVENING, organizationId: "t_1" }, [story("new")]);
    await stories().saveFetched({ fetchedAt: MORNING, organizationId: "t_1" }, [
      story("a"),
      story("b"),
    ]);

    await expect(stories().listUnusedBefore(EVENING, 1)).resolves.toHaveLength(1);
    const old = await stories().listUnusedBefore(EVENING, 10);
    expect(old).toHaveLength(2);
    await stories().deleteByIds(old.map(({ id }) => id));

    const left = await d1.client.newsStory.findMany();
    expect(left.map(({ title }) => title)).toEqual(["new"]);
  });

  it("keeps an old story while a post was written from it", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedStory(d1.client, "s_used", "t_1", { fetchedAt: MORNING });
    await seedStory(d1.client, "s_unused", "t_1", { fetchedAt: MORNING });
    await seedPost(d1.client, "cp_1", { organizationId: "t_1", storyId: "s_used" });

    await expect(stories().listUnusedBefore(EVENING, 10)).resolves.toMatchObject([
      { id: "s_unused" },
    ]);
    await stories().deleteByIds(["s_used", "s_unused"]);
    await expect(d1.client.newsStory.findMany()).resolves.toMatchObject([{ id: "s_used" }]);

    await d1.client.contentPost.deleteMany();
    await expect(stories().listUnusedBefore(EVENING, 10)).resolves.toMatchObject([
      { id: "s_used" },
    ]);
  });

  it("finds a story only for its own organization and keeps the article read for it", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedOrganization(d1.client, "t_2");
    await seedStory(d1.client, "s_1", "t_1");

    await stories().saveArticle("s_1", "The whole article.");

    await expect(
      stories().findOfOrganization({ id: "s_1", organizationId: "t_1" }),
    ).resolves.toMatchObject({ id: "s_1", article: "The whole article." });
    await expect(
      stories().findOfOrganization({ id: "s_1", organizationId: "t_2" }),
    ).resolves.toBeNull();
  });
});
