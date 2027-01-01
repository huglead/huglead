import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { ContentVersionRepository } from "../../src/repositories/content-version.repository.js";
import { seedOrganization, seedPost, seedStory } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const START = new Date("2026-06-01T07:00:00.000Z");
const LATER = new Date("2026-06-01T07:03:01.000Z");
const MONTHS_LATER = new Date("2026-09-01T07:00:00.000Z");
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

    for (const state of ["idle", "sending", "posted", "unsure"] as const) {
      await d1.client.contentVersion.updateMany({ data: { state } });
      await expect(versions().saveText(PLACE, "Already out")).resolves.toBe(false);
    }

    await expect(stored()).resolves.toMatchObject([{ text: "Edited" }]);
    await d1.client.contentVersion.updateMany({ data: { state: "failed" } });
    await expect(
      versions().saveText({ ...PLACE, organizationId: "t_2" }, "Not theirs"),
    ).resolves.toBe(false);
    await expect(versions().saveText(PLACE, "Changed")).resolves.toBe(true);
    await expect(stored()).resolves.toMatchObject([{ text: "Changed" }]);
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

  describe("while it is sent", () => {
    const VERSION = { postId: "cp_1", writingStartedAt: START };
    const SENDING = { at: LATER, postId: "cp_1", versionIds: ["v_1", "v_2"] };

    async function version(id = "v_1") {
      return d1.client.contentVersion.findUniqueOrThrow({ where: { id } });
    }

    beforeEach(async () => {
      await d1.client.contentVersion.createMany({
        data: [
          { ...VERSION, id: "v_1", network: "x", writing: "ready" },
          { ...VERSION, id: "v_2", network: "linkedin", writing: "failed" },
        ],
      });
    });

    it("is included for the networks it is scheduled for, until the post is scheduled", async () => {
      const included = async () =>
        (await d1.client.contentVersion.findMany({ where: { isIncluded: true } })).map(
          ({ id }) => id,
        );

      await versions().includeNetworks("cp_1", ["x"]);
      await expect(included()).resolves.toEqual(["v_1"]);
      await versions().includeNetworks("cp_1", ["linkedin"]);
      await expect(included()).resolves.toEqual(["v_2"]);

      await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { status: "scheduled" } });
      await versions().includeNetworks("cp_1", ["linkedin", "x"]);
      await expect(included()).resolves.toEqual(["v_2"]);
    });

    it("starts with the written versions of the post that just left", async () => {
      await expect(versions().startSending(SENDING)).resolves.toBe(false);
      await d1.client.contentPost.update({
        where: { id: "cp_1" },
        data: { scheduledAt: START, status: "out" },
      });
      await expect(versions().startSending(SENDING)).resolves.toBe(false);
      await d1.client.contentPost.update({
        where: { id: "cp_1" },
        data: { discardedAt: LATER, scheduledAt: LATER },
      });
      await expect(versions().startSending(SENDING)).resolves.toBe(false);
      await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt: null } });

      await expect(versions().startSending(SENDING)).resolves.toBe(true);
      await expect(versions().startSending(SENDING)).resolves.toBe(false);
      await expect(version()).resolves.toMatchObject({
        isIncluded: true,
        sendingSince: LATER,
        state: "sending",
      });
      await expect(version("v_2")).resolves.toMatchObject({ isIncluded: false, state: "idle" });
    });

    it("is sent again only when it failed, while social posts are on, and once", async () => {
      await d1.client.contentPost.update({ where: { id: "cp_1" }, data: { status: "out" } });

      for (const state of ["idle", "sending", "posted", "unsure"] as const) {
        await d1.client.contentVersion.update({ where: { id: "v_1" }, data: { state } });
        await expect(versions().sendAgain("v_1", LATER)).resolves.toBe(false);
      }

      await d1.client.contentVersion.update({
        where: { id: "v_1" },
        data: { failure: "refused", failureDetail: "No.", state: "failed" },
      });
      await d1.client.contentSettings.create({ data: { isOn: false, organizationId: "t_1" } });
      await expect(versions().sendAgain("v_1", LATER)).resolves.toBe(false);
      await d1.client.contentSettings.update({
        where: { organizationId: "t_1" },
        data: { isOn: true },
      });
      await expect(
        Promise.all([versions().sendAgain("v_1", LATER), versions().sendAgain("v_1", LATER)]),
      ).resolves.toEqual(expect.arrayContaining([true, false]));
      await expect(version()).resolves.toMatchObject({
        failure: null,
        failureDetail: null,
        sendingSince: LATER,
        state: "sending",
      });
    });

    it("changes only from the step that was read", async () => {
      await d1.client.contentVersion.update({
        where: { id: "v_1" },
        data: { sendingSince: START, state: "sending" },
      });
      const read = await version();

      await expect(versions().changeSending(read, { adaptlyPostId: "ap_1" })).resolves.toBe(true);
      await expect(versions().changeSending(read, { adaptlyPostId: "ap_2" })).resolves.toBe(false);

      for (const other of [
        { publishAskedAt: LATER },
        { sendingSince: LATER },
        { state: "failed" },
      ] as const) {
        const step = { ...read, adaptlyPostId: "ap_1", ...other };
        await expect(versions().changeSending(step, { state: "unsure" })).resolves.toBe(false);
      }

      await expect(versions().findWithPost({ adaptlyPostId: "ap_1" })).resolves.toMatchObject({
        id: "v_1",
        post: { id: "cp_1", story: { id: "s_1" } },
      });
      await expect(versions().findWithPost({ adaptlyPostId: "ap_2" })).resolves.toBeNull();
      await d1.client.contentOldPost.create({ data: { id: "ap_2", versionId: "v_1" } });
      await expect(versions().findWithPost({ adaptlyPostId: "ap_2" })).resolves.toMatchObject({
        adaptlyPostId: "ap_1",
        id: "v_1",
      });
      await expect(versions().findWithPost({ id: "v_9" })).resolves.toBeNull();
    });

    it("may be published only from the step that was read, while its account is connected", async () => {
      await d1.client.contentAccount.create({
        data: {
          id: "ca_1",
          attemptedAt: START,
          knownAccountIds: [],
          linkToken: "token",
          network: "x",
          organizationId: "t_1",
          state: "state",
        },
      });
      const setAccount = async (connectedAt: Date | null) =>
        d1.client.contentAccount.update({ where: { id: "ca_1" }, data: { connectedAt } });
      const sending = { adaptlyPostId: "ap_1", sendingSince: START, state: "sending" } as const;
      await d1.client.contentVersion.update({ where: { id: "v_1" }, data: sending });
      const read = await version();
      const claim = async (step = read) => versions().claimPublishing(step, LATER);

      await expect(claim()).resolves.toBe(false);
      await d1.client.contentVersion.update({
        where: { id: "v_1" },
        data: { accountId: "ca_1" },
      });
      await expect(claim()).resolves.toBe(false);
      await setAccount(START);
      await expect(claim({ ...read, adaptlyPostId: "ap_2" })).resolves.toBe(false);
      await expect(claim()).resolves.toBe(true);
      await expect(claim()).resolves.toBe(false);
      await expect(version()).resolves.toMatchObject({ publishAskedAt: LATER });
    });

    it("ends as posted only with the post it holds, and once", async () => {
      const posted = { postUrl: "https://x.com/i/status/1", postedAt: LATER };
      const mark = async (adaptlyPostId: string) =>
        versions().markPosted({ adaptlyPostId, id: "v_1" }, posted);
      await d1.client.contentVersion.update({
        where: { id: "v_1" },
        data: { adaptlyPostId: "ap_1", failure: "refused", failureDetail: "No." },
      });

      await mark("ap_1");
      await expect(version()).resolves.toMatchObject({ postedAt: null, state: "idle" });
      await d1.client.contentVersion.update({ where: { id: "v_1" }, data: { state: "failed" } });
      await mark("ap_2");
      await expect(version()).resolves.toMatchObject({ postedAt: null, state: "failed" });
      await mark("ap_1");
      await expect(version()).resolves.toMatchObject({
        ...posted,
        failure: null,
        failureDetail: null,
        state: "posted",
      });
    });

    it("is listed page by page while nobody knows how it ended", async () => {
      await d1.client.contentVersion.updateMany({
        data: { sendingSince: START, state: "sending" },
      });
      const list = async (
        after: string,
        sendingBefore: Date,
        state: "sending" | "unsure" = "sending",
      ) => {
        const page = { after, limit: 1, sendingBefore, state };
        return (await versions().listUnconfirmed(page)).map(({ id }) => id);
      };

      await expect(list("", START)).resolves.toEqual([]);
      await expect(list("", LATER)).resolves.toEqual(["v_1"]);
      await expect(list("v_1", LATER)).resolves.toEqual(["v_2"]);
      await expect(list("", MONTHS_LATER)).resolves.toEqual(["v_1"]);
      await expect(list("", LATER, "unsure")).resolves.toEqual([]);
      await d1.client.contentVersion.updateMany({ data: { state: "unsure" } });
      await expect(list("", LATER)).resolves.toEqual([]);
      await expect(list("", LATER, "unsure")).resolves.toEqual(["v_1"]);
    });

    it("is left over when it holds a post, isn't leaving and is discarded, or its organization is gone", async () => {
      const list = async (after = "", organizationId?: string) => {
        const page = {
          after,
          askedBefore: LATER,
          discardedBefore: LATER,
          limit: 1,
          organizationId,
        };
        return (await versions().listLeftover(page)).map(({ id }) => id);
      };
      const hold = async (id: string, data: Prisma.ContentVersionUncheckedUpdateInput) =>
        d1.client.contentVersion.update({ where: { id }, data });

      const setDiscarded = async (discardedAt: Date | null) =>
        d1.client.contentPost.update({ where: { id: "cp_1" }, data: { discardedAt } });

      await setDiscarded(START);
      await hold("v_1", { state: "failed" });
      await expect(list()).resolves.toEqual([]);
      await hold("v_1", { adaptlyPostId: "ap_1" });
      await hold("v_2", { adaptlyPostId: "ap_2", state: "idle" });

      for (const discardedAt of [null, LATER]) {
        await setDiscarded(discardedAt);
        await expect(list()).resolves.toEqual([]);
      }

      await setDiscarded(START);
      await expect(list()).resolves.toEqual(["v_1"]);
      await expect(list("v_1")).resolves.toEqual(["v_2"]);
      await expect(list("", "t_1")).resolves.toEqual(["v_1"]);
      await expect(list("", "t_2")).resolves.toEqual([]);

      await hold("v_1", { state: "posted" });
      await hold("v_2", { publishAskedAt: START, state: "sending" });
      await expect(list()).resolves.toEqual([]);
      await setDiscarded(null);
      await d1.client.organization.update({ where: { id: "t_1" }, data: { deletedAt: LATER } });
      await expect(list()).resolves.toEqual(["v_2"]);
      await hold("v_2", { publishAskedAt: LATER });
      await expect(list()).resolves.toEqual([]);
      await hold("v_2", { publishAskedAt: null, state: "unsure" });
      await expect(list()).resolves.toEqual(["v_2"]);
      await hold("v_2", { state: "failed" });
      await expect(list()).resolves.toEqual(["v_2"]);
    });
  });
});
