import { beforeEach, describe, expect, it } from "vitest";
import { ContentVersionRepository } from "../../src/repositories/content-version.repository.js";
import { seedOrganization, seedPost, seedStory } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const START = new Date("2026-06-01T07:00:00.000Z");
const LATER = new Date("2026-06-01T07:03:01.000Z");
const STALLED_BEFORE = new Date("2026-06-01T07:00:01.000Z");
const PLACE = { network: "x", organizationId: "t_1", postId: "cp_1" } as const;

function versions(): ContentVersionRepository {
  return new ContentVersionRepository(d1.client);
}

async function seedText(
  postId: string,
  data: { discardedAt?: Date; minute: number; network?: "linkedin" | "x"; storyId?: string },
): Promise<void> {
  const { discardedAt, minute, network = "x", storyId = "s_1" } = data;
  await seedPost(
    d1.client,
    postId,
    { organizationId: "t_1", storyId },
    { createdAt: new Date(START.getTime() + minute * 60_000), discardedAt },
  );
  await d1.client.contentVersion.create({
    data: {
      network,
      postId,
      text: `Text of ${postId}`,
      writing: "ready",
      writingStartedAt: START,
    },
  });
}

async function stored() {
  return d1.client.contentVersion.findMany({
    orderBy: { network: "asc" },
    select: { network: true, text: true, writing: true, writingStartedAt: true },
  });
}

describe("ContentVersionRepository on D1", () => {
  beforeEach(async () => {
    await seedOrganization(d1.client, "t_1");
    await seedStory(d1.client, "s_1", "t_1");
    await seedStory(d1.client, "s_2", "t_1");
    await seedPost(d1.client, "cp_1", { organizationId: "t_1", storyId: "s_1" });
  });

  it("starts, finishes and fails versions one by one", async () => {
    const run = { networks: ["linkedin", "x"], postId: "cp_1", startedAt: START } as const;

    await expect(versions().startWriting(run, STALLED_BEFORE)).resolves.toBe(true);
    await versions().finishWriting(
      { network: "linkedin", postId: "cp_1", startedAt: START },
      "Written",
    );
    await versions().failWriting(run);

    await expect(stored()).resolves.toEqual([
      { network: "linkedin", text: "Written", writing: "ready", writingStartedAt: START },
      { network: "x", text: "", writing: "failed", writingStartedAt: START },
    ]);
  });

  it("starts again only what failed or stalled, and an earlier run changes nothing after that", async () => {
    const first = { networks: ["x"], postId: "cp_1", startedAt: START } as const;
    const second = { ...first, startedAt: LATER };
    await versions().startWriting(first, START);

    await expect(versions().startWriting(second, START)).resolves.toBe(false);
    await expect(versions().startWriting(second, STALLED_BEFORE)).resolves.toBe(true);
    await versions().finishWriting({ network: "x", postId: "cp_1", startedAt: START }, "Late");
    await versions().failWriting(first);
    await expect(stored()).resolves.toMatchObject([
      { text: "", writing: "writing", writingStartedAt: LATER },
    ]);

    await versions().failWriting(second);
    await expect(versions().startWriting(first, START)).resolves.toBe(true);
    await versions().finishWriting({ network: "x", postId: "cp_1", startedAt: START }, "Written");
    await expect(versions().startWriting(second, LATER)).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject([{ text: "Written", writing: "ready" }]);
  });

  it("saves an edit of a written version for its own organization only", async () => {
    await versions().startWriting(
      { networks: ["x"], postId: "cp_1", startedAt: START },
      STALLED_BEFORE,
    );
    await expect(versions().saveText(PLACE, "Too early")).resolves.toBe(false);
    await versions().finishWriting({ network: "x", postId: "cp_1", startedAt: START }, "Written");

    await expect(
      versions().saveText({ ...PLACE, organizationId: "t_2" }, "Not theirs"),
    ).resolves.toBe(false);
    await expect(versions().saveText({ ...PLACE, network: "linkedin" }, "None")).resolves.toBe(
      false,
    );
    await expect(stored()).resolves.toMatchObject([{ text: "Written" }]);
    await expect(versions().saveText(PLACE, "Edited")).resolves.toBe(true);
    await expect(stored()).resolves.toMatchObject([{ text: "Edited" }]);

    await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt: LATER } });
    await expect(versions().saveText(PLACE, "Discarded")).resolves.toBe(false);
    await d1.client.contentPost.update({
      where: { id: "cp_1" },
      data: { discardedAt: null, status: "out" },
    });
    await expect(versions().saveText(PLACE, "Already out")).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject([{ text: "Edited" }]);
  });

  it("lists the newest texts of the same story and of other stories, without this post", async () => {
    await seedText("cp_a", { minute: 1 });
    await seedText("cp_b", { minute: 2 });
    await seedText("cp_c", { minute: 3, storyId: "s_2" });
    await seedText("cp_d", { minute: 4, storyId: "s_2" });
    await seedText("cp_gone", { discardedAt: LATER, minute: 5, storyId: "s_2" });
    await seedText("cp_linkedin", { minute: 6, network: "linkedin", storyId: "s_2" });
    await versions().startWriting(
      { networks: ["x"], postId: "cp_1", startedAt: START },
      STALLED_BEFORE,
    );
    const input = { ...PLACE, limit: 5, storyId: "s_1" };

    await expect(versions().listTextsOfStory(input)).resolves.toEqual([
      "Text of cp_b",
      "Text of cp_a",
    ]);
    await expect(versions().listTextsOfStory({ ...input, postId: "cp_b" })).resolves.toEqual([
      "Text of cp_a",
    ]);
    await expect(versions().listTextsOfOtherStories(input)).resolves.toEqual([
      "Text of cp_d",
      "Text of cp_c",
    ]);
    await expect(versions().listTextsOfOtherStories({ ...input, limit: 1 })).resolves.toEqual([
      "Text of cp_d",
    ]);
  });
});
