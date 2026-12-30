import { beforeEach, describe, expect, it } from "vitest";
import { ContentPostRepository } from "../../src/repositories/content-post.repository.js";
import { seedOrganization, seedPost, seedStory, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const MORNING = new Date("2026-06-01T07:00:00.000Z");
const NOON = new Date("2026-06-01T12:00:00.000Z");
const EVENING = new Date("2026-06-01T17:00:00.000Z");
const TOMORROW = new Date("2026-06-02T08:00:00.000Z");
const OURS = { organizationId: "t_1", storyId: "s_1" };
const LIST = { limit: 10, organizationId: "t_1", textLength: 20 };

function posts(): ContentPostRepository {
  return new ContentPostRepository(d1.client);
}

async function listedIds(input: { limit?: number; storyId?: string } = {}): Promise<string[]> {
  const outlines = await posts().listOutlines({ ...LIST, ...input });
  return outlines.map(({ id }) => id);
}

async function storedIds(): Promise<string[]> {
  const stored = await d1.client.contentPost.findMany({ orderBy: { id: "asc" } });
  return stored.map(({ id }) => id);
}

describe("ContentPostRepository on D1", () => {
  beforeEach(async () => {
    await seedOrganization(d1.client, "t_1");
    await seedOrganization(d1.client, "t_2");
    await seedStory(d1.client, "s_1", "t_1", { photoKey: "content/t_1/a.webp" });
    await seedStory(d1.client, "s_2", "t_1");
    await seedStory(d1.client, "s_other", "t_2");
  });

  it("creates a draft that is found with its story and versions, only by its organization", async () => {
    await seedUser(d1.client, "u_1");
    await posts().create({
      ...OURS,
      id: "cp_1",
      createdAt: MORNING,
      createdById: "u_1",
      scheduledAt: TOMORROW,
    });
    await d1.client.contentVersion.create({
      data: { network: "x", postId: "cp_1", writingStartedAt: MORNING },
    });

    const found = await posts().findOfOrganization({ id: "cp_1", organizationId: "t_1" });

    expect(found).toMatchObject({
      createdAt: MORNING,
      createdById: "u_1",
      discardedAt: null,
      hasStoryLink: true,
      scheduledAt: TOMORROW,
      status: "draft",
      story: { id: "s_1" },
      versions: [{ network: "x", text: "", writing: "writing", writingStartedAt: MORNING }],
    });
    await expect(posts().findById("cp_1")).resolves.toEqual(found);
    await expect(
      posts().findOfOrganization({ id: "cp_1", organizationId: "t_2" }),
    ).resolves.toBeNull();
  });

  it("lists the newest posts first, with the start of each text", async () => {
    await seedPost(d1.client, "cp_old", OURS, { createdAt: MORNING, scheduledAt: TOMORROW });
    await seedPost(
      d1.client,
      "cp_new",
      { ...OURS, storyId: "s_2" },
      { createdAt: NOON, hasStoryLink: false, status: "scheduled" },
    );
    await seedPost(d1.client, "cp_gone", OURS, { createdAt: EVENING, discardedAt: EVENING });
    await seedPost(d1.client, "cp_theirs", { organizationId: "t_2", storyId: "s_other" });
    await d1.client.contentVersion.createMany({
      data: [
        {
          network: "linkedin",
          postId: "cp_old",
          text: "A village keeps its clock four minutes wrong.",
          writing: "ready",
          writingStartedAt: MORNING,
        },
        { network: "x", postId: "cp_old", writing: "failed", writingStartedAt: NOON },
      ],
    });

    const listed = await posts().listOutlines(LIST);

    expect(listed.map(({ id }) => id)).toEqual(["cp_new", "cp_old"]);
    expect(listed[0]).toMatchObject({
      hasStoryLink: false,
      photoKey: null,
      status: "scheduled",
      storyId: "s_2",
      versions: [],
    });
    expect(listed[1]).toMatchObject({
      createdAt: MORNING,
      hasStoryLink: true,
      photoKey: "content/t_1/a.webp",
      publisher: "The Ledger",
      scheduledAt: TOMORROW,
      status: "draft",
      title: "Title of s_1",
    });
    expect(listed[1]?.versions).toHaveLength(2);
    expect(listed[1]?.versions).toEqual(
      expect.arrayContaining([
        {
          network: "linkedin",
          text: "A village keeps its ",
          writing: "ready",
          writingStartedAt: MORNING,
        },
        { network: "x", text: "", writing: "failed", writingStartedAt: NOON },
      ]),
    );
    await expect(listedIds({ limit: 1 })).resolves.toEqual(["cp_new"]);
    await expect(listedIds({ storyId: "s_1" })).resolves.toEqual(["cp_old"]);
  });

  it("counts the drafts that aren't discarded", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await seedPost(d1.client, "cp_2", OURS, { status: "scheduled" });
    await seedPost(d1.client, "cp_3", OURS, { discardedAt: NOON });
    await seedPost(d1.client, "cp_4", { organizationId: "t_2", storyId: "s_other" });

    await expect(posts().countDrafts("t_1")).resolves.toBe(1);
  });

  it("changes the story link of a post its organization still has and hasn't sent", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await seedPost(d1.client, "cp_out", OURS, { status: "out" });
    await seedPost(d1.client, "cp_gone", OURS, { discardedAt: NOON });

    await expect(posts().setStoryLink({ id: "cp_1", organizationId: "t_2" }, false)).resolves.toBe(
      false,
    );
    await expect(
      posts().setStoryLink({ id: "cp_out", organizationId: "t_1" }, false),
    ).resolves.toBe(false);
    await expect(
      posts().setStoryLink({ id: "cp_gone", organizationId: "t_1" }, false),
    ).resolves.toBe(false);
    await expect(d1.client.contentPost.count({ where: { hasStoryLink: true } })).resolves.toBe(3);

    await expect(posts().setStoryLink({ id: "cp_1", organizationId: "t_1" }, false)).resolves.toBe(
      true,
    );
    await expect(posts().findById("cp_1")).resolves.toMatchObject({ hasStoryLink: false });
  });

  it("discards a post, keeps its versions for a restore, and leaves other organizations' alone", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await seedPost(d1.client, "cp_out", OURS, { status: "out" });
    await d1.client.contentVersion.create({
      data: { network: "x", postId: "cp_1", text: "Kept", writingStartedAt: MORNING },
    });
    const mine = { id: "cp_1", organizationId: "t_1" };
    const theirs = { id: "cp_1", organizationId: "t_2" };

    await expect(posts().discard(theirs, NOON)).resolves.toBe(false);
    await expect(posts().discard({ ...mine, id: "cp_out" }, NOON)).resolves.toBe(false);
    await expect(posts().discard(mine, NOON)).resolves.toBe(true);
    await expect(posts().discard(mine, EVENING)).resolves.toBe(false);
    await expect(posts().findOfOrganization(mine)).resolves.toBeNull();
    await expect(posts().findById("cp_1")).resolves.toMatchObject({ discardedAt: NOON });

    await expect(posts().restore(theirs)).resolves.toBe(false);
    await expect(posts().findOfOrganization(mine)).resolves.toBeNull();
    await expect(posts().restore(mine)).resolves.toBe(true);
    await expect(posts().findOfOrganization(mine)).resolves.toMatchObject({
      versions: [{ text: "Kept" }],
    });
  });

  it("deletes one post, the posts discarded before a time, and those of a deleted organization", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await seedPost(d1.client, "cp_long_gone", OURS, { discardedAt: MORNING });
    await seedPost(d1.client, "cp_gone", OURS, { discardedAt: NOON });
    await seedPost(d1.client, "cp_kept", OURS);
    await seedPost(d1.client, "cp_theirs", { organizationId: "t_2", storyId: "s_other" });

    await posts().deleteById("cp_1");
    await posts().deleteDiscarded(NOON);
    await expect(storedIds()).resolves.toEqual(["cp_gone", "cp_kept", "cp_theirs"]);

    await posts().deleteOfDeletedOrganization("t_1");
    await expect(storedIds()).resolves.toHaveLength(3);
    await d1.client.organization.update({ where: { id: "t_1" }, data: { deletedAt: NOON } });
    await posts().deleteOfDeletedOrganization("t_1");
    await expect(storedIds()).resolves.toEqual(["cp_theirs"]);
  });
});
