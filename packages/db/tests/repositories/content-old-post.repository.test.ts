import { beforeEach, describe, expect, it } from "vitest";
import { ContentOldPostRepository } from "../../src/repositories/content-old-post.repository.js";
import { seedOrganization, seedPost, seedStory } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-06-01T07:00:00.000Z");
const LATER = new Date("2026-06-01T07:00:01.000Z");

function oldPosts(): ContentOldPostRepository {
  return new ContentOldPostRepository(d1.client);
}

async function unwanted(after = "", organizationId?: string): Promise<string[]> {
  const page = { after, discardedBefore: LATER, limit: 1, organizationId };
  const listed = await oldPosts().listUnwanted(page);
  return listed.map(({ id, version: { network } }) => `${id} on ${network}`);
}

describe("ContentOldPostRepository on D1", () => {
  beforeEach(async () => {
    await seedOrganization(d1.client, "t_1");
    await seedStory(d1.client, "s_1", "t_1");
    await seedPost(d1.client, "cp_1", { organizationId: "t_1", storyId: "s_1" });
    await d1.client.contentVersion.createMany({
      data: [
        { id: "v_1", network: "x", postId: "cp_1", writingStartedAt: NOW },
        { id: "v_2", network: "linkedin", postId: "cp_1", writingStartedAt: NOW },
      ],
    });
  });

  it("adds a post once, and none of a version that is gone", async () => {
    await expect(oldPosts().add({ id: "ap_1", versionId: "v_1" })).resolves.toBe(true);
    await expect(oldPosts().add({ id: "ap_1", versionId: "v_1" })).resolves.toBe(true);
    await expect(oldPosts().add({ id: "ap_2", versionId: "v_9" })).resolves.toBe(false);

    await expect(d1.client.contentOldPost.findMany()).resolves.toEqual([
      { id: "ap_1", versionId: "v_1" },
    ]);
  });

  it("lists the posts of one version", async () => {
    await oldPosts().add({ id: "ap_1", versionId: "v_1" });
    await oldPosts().add({ id: "ap_2", versionId: "v_2" });

    await expect(oldPosts().listOfVersion("v_1")).resolves.toEqual([
      { id: "ap_1", version: { network: "x" }, versionId: "v_1" },
    ]);
  });

  it("lists posts page by page only when theirs is discarded or their organization is gone", async () => {
    await oldPosts().add({ id: "ap_1", versionId: "v_1" });
    await oldPosts().add({ id: "ap_2", versionId: "v_2" });

    for (const discardedAt of [null, LATER]) {
      await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt } });
      await expect(unwanted()).resolves.toEqual([]);
    }

    await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt: NOW } });
    await expect(unwanted()).resolves.toEqual(["ap_1 on x"]);
    await expect(unwanted("ap_1")).resolves.toEqual(["ap_2 on linkedin"]);
    await expect(unwanted("ap_2")).resolves.toEqual([]);

    await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt: null } });
    await d1.client.organization.update({ where: { id: "t_1" }, data: { deletedAt: NOW } });
    await expect(unwanted("", "t_1")).resolves.toEqual(["ap_1 on x"]);
    await expect(unwanted("", "t_2")).resolves.toEqual([]);

    await oldPosts().deleteById("ap_1");
    await expect(unwanted()).resolves.toEqual(["ap_2 on linkedin"]);
  });
});
