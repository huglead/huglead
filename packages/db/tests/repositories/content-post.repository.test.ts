import { beforeEach, describe, expect, it } from "vitest";
import { ContentPostRepository } from "../../src/repositories/content-post.repository.js";
import {
  seedMember,
  seedOrganization,
  seedPost,
  seedStory,
  seedUser,
} from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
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
      hasStoryLink: false,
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
      hasStoryLink: false,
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
        {
          network: "x",
          postId: "cp_old",
          isIncluded: true,
          postedAt: EVENING,
          state: "posted",
          writing: "failed",
          writingStartedAt: NOON,
        },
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
      missedAt: null,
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
          isIncluded: false,
          network: "linkedin",
          postedAt: null,
          state: "idle",
          text: "A village keeps its ",
          writing: "ready",
          writingStartedAt: MORNING,
        },
        {
          isIncluded: true,
          network: "x",
          postedAt: EVENING,
          state: "posted",
          text: "",
          writing: "failed",
          writingStartedAt: NOON,
        },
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

  it("changes the story link of a post that is out only while LinkedIn hasn't taken it", async () => {
    await seedPost(d1.client, "cp_1", OURS, { status: "out" });
    await d1.client.contentVersion.createMany({
      data: [
        { network: "linkedin", postId: "cp_1", state: "sending", writingStartedAt: MORNING },
        { network: "x", postId: "cp_1", state: "failed", writingStartedAt: MORNING },
      ],
    });
    const change = async () => posts().setStoryLink({ id: "cp_1", organizationId: "t_1" }, false);

    await expect(change()).resolves.toBe(false);
    await d1.client.contentVersion.updateMany({
      where: { network: "linkedin" },
      data: { state: "failed" },
    });
    await expect(change()).resolves.toBe(true);
  });

  it("publishes a draft or a scheduled post of its organization once", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await seedPost(d1.client, "cp_2", OURS, { status: "scheduled" });
    await seedPost(d1.client, "cp_gone", OURS, { discardedAt: NOON });
    const publish = async (id: string, organizationId = "t_1") =>
      posts().publish({ id, organizationId }, NOON);

    await expect(publish("cp_1", "t_2")).resolves.toBe(false);
    await expect(publish("cp_gone")).resolves.toBe(false);
    await expect(Promise.all([publish("cp_1"), publish("cp_1")])).resolves.toEqual(
      expect.arrayContaining([true, false]),
    );
    await expect(publish("cp_2")).resolves.toBe(true);
    await expect(posts().findById("cp_1")).resolves.toMatchObject({
      scheduledAt: NOON,
      status: "out",
      undecidedSince: NOON,
    });
  });

  it("schedules a draft, moves it and takes it back, until it is out", async () => {
    await seedUser(d1.client, "u_1");
    await seedPost(d1.client, "cp_1", OURS, { missedAt: MORNING });
    await seedPost(d1.client, "cp_out", OURS, { status: "out" });
    await seedPost(d1.client, "cp_gone", OURS, { discardedAt: NOON });
    const mine = { id: "cp_1", organizationId: "t_1" };
    const schedule = async (id: string, scheduledAt: Date, organizationId = "t_1") =>
      posts().schedule({ id, organizationId }, { scheduledAt, scheduledById: "u_1" });

    await expect(schedule("cp_1", EVENING, "t_2")).resolves.toBe(false);
    await expect(schedule("cp_out", EVENING)).resolves.toBe(false);
    await expect(schedule("cp_gone", EVENING)).resolves.toBe(false);
    await expect(posts().unschedule(mine)).resolves.toBe(false);

    await expect(schedule("cp_1", EVENING)).resolves.toBe(true);
    await expect(posts().findById("cp_1")).resolves.toMatchObject({
      missedAt: null,
      scheduledAt: EVENING,
      scheduledById: "u_1",
      status: "scheduled",
    });
    await expect(schedule("cp_1", TOMORROW)).resolves.toBe(true);

    await expect(posts().unschedule({ ...mine, organizationId: "t_2" })).resolves.toBe(false);
    await expect(posts().unschedule(mine)).resolves.toBe(true);
    await expect(posts().findById("cp_1")).resolves.toMatchObject({
      scheduledAt: TOMORROW,
      status: "draft",
    });
  });

  it("lets a scheduled post leave once, only at the time that was read", async () => {
    await seedPost(d1.client, "cp_1", OURS, { scheduledAt: NOON, status: "scheduled" });
    await seedPost(d1.client, "cp_draft", OURS, { scheduledAt: NOON });
    await seedPost(d1.client, "cp_gone", OURS, {
      discardedAt: MORNING,
      scheduledAt: NOON,
      status: "scheduled",
    });
    const leave = async (id: string, scheduledAt = NOON) =>
      posts().leave({ id, scheduledAt }, EVENING);

    await expect(leave("cp_1", MORNING)).resolves.toBe(false);
    await expect(leave("cp_draft")).resolves.toBe(false);
    await expect(leave("cp_gone")).resolves.toBe(false);
    await expect(Promise.all([leave("cp_1"), leave("cp_1")])).resolves.toEqual(
      expect.arrayContaining([true, false]),
    );
    await expect(posts().findById("cp_1")).resolves.toMatchObject({
      missedAt: EVENING,
      scheduledAt: EVENING,
      status: "out",
      undecidedSince: EVENING,
    });
  });

  it("sends nothing out while social posts are off, whichever way a post leaves", async () => {
    const scheduled = { scheduledAt: NOON, status: "scheduled" } as const;
    const turn = async (isOn: boolean) =>
      d1.client.contentSettings.upsert({
        where: { organizationId: "t_1" },
        create: { isOn, organizationId: "t_1" },
        update: { isOn },
      });
    const leave = async (id: string) => posts().leave({ id, scheduledAt: NOON }, EVENING);
    const publish = async (id: string) => posts().publish({ id, organizationId: "t_1" }, EVENING);
    await seedPost(d1.client, "cp_1", OURS, scheduled);
    await seedPost(d1.client, "cp_2", OURS);
    await turn(false);

    await expect(leave("cp_1")).resolves.toBe(false);
    await expect(publish("cp_2")).resolves.toBe(false);
    await expect(d1.client.contentPost.count({ where: { status: "out" } })).resolves.toBe(0);

    await turn(true);
    await expect(leave("cp_1")).resolves.toBe(true);
    await expect(publish("cp_2")).resolves.toBe(true);
  });

  describe("posts that are due", () => {
    const DUE = { after: "", dueAfter: MORNING, dueUntil: NOON, limit: 10 };
    const dueIds = async (input: { after?: string; limit?: number } = {}) =>
      (await posts().listDue({ ...DUE, ...input })).map(({ id }) => id);

    beforeEach(async () => {
      await seedUser(d1.client, "u_1");
      await seedUser(d1.client, "u_left");
      await seedMember(d1.client, "t_1", "u_1");
      await d1.client.organization.update({
        where: { id: "t_1" },
        data: { betaStartedAt: MORNING },
      });
      await d1.client.contentAccount.create({
        data: {
          attemptedAt: MORNING,
          connectedAt: MORNING,
          knownAccountIds: [],
          linkToken: "token",
          network: "x",
          organizationId: "t_1",
          state: "state",
        },
      });

      for (const id of ["cp_1", "cp_2"]) {
        await seedPost(d1.client, id, OURS, {
          scheduledAt: NOON,
          scheduledById: "u_1",
          status: "scheduled",
        });
      }
    });

    it("are the scheduled ones whose time has come, page by page", async () => {
      const scheduled = { scheduledById: "u_1", status: "scheduled" } as const;
      await seedPost(d1.client, "cp_later", OURS, { ...scheduled, scheduledAt: EVENING });
      await seedPost(d1.client, "cp_late", OURS, { ...scheduled, scheduledAt: MORNING });
      await seedPost(d1.client, "cp_draft", OURS, { scheduledAt: NOON, scheduledById: "u_1" });
      await seedPost(d1.client, "cp_left", OURS, {
        scheduledAt: NOON,
        scheduledById: "u_left",
        status: "scheduled",
      });
      await seedPost(d1.client, "cp_nobody", OURS, { scheduledAt: NOON, status: "scheduled" });
      await seedPost(d1.client, "cp_gone", OURS, {
        ...scheduled,
        discardedAt: MORNING,
        scheduledAt: NOON,
      });

      await expect(posts().listDue({ ...DUE, limit: 1 })).resolves.toEqual([
        { id: "cp_1", organizationId: "t_1", scheduledAt: NOON },
      ]);
      await expect(dueIds()).resolves.toEqual(["cp_1", "cp_2"]);
      await expect(dueIds({ after: "cp_1" })).resolves.toEqual(["cp_2"]);
    });

    it("wait while their organization may not post", async () => {
      const { contentAccount, contentSettings, organization } = d1.client;
      const ours = { where: { organizationId: "t_1" } };
      const us = { where: { id: "t_1" } };
      await contentSettings.create({ data: { organizationId: "t_1" } });
      await expect(dueIds()).resolves.toHaveLength(2);

      await contentSettings.update({ ...ours, data: { isOn: false } });
      await expect(dueIds()).resolves.toEqual([]);
      await contentSettings.update({ ...ours, data: { isOn: true } });

      await contentAccount.updateMany({ ...ours, data: { connectedAt: null } });
      await expect(dueIds()).resolves.toEqual([]);
      await contentAccount.updateMany({ ...ours, data: { connectedAt: NOON } });

      await organization.update({ ...us, data: { betaStartedAt: null } });
      await expect(dueIds()).resolves.toEqual([]);
      await organization.update({ ...us, data: { betaStartedAt: NOON, deletedAt: NOON } });
      await expect(dueIds()).resolves.toEqual([]);
      await organization.update({ ...us, data: { deletedAt: null } });

      await expect(dueIds()).resolves.toHaveLength(2);
    });

    it("are read without looking at every post", async () => {
      const [plan = []] = await readPlans(d1, async () => posts().listDue(DUE));

      expect(plan.join("\n")).toContain("content_post_status_scheduledAt_idx");
      expect(plan.filter((step) => step.startsWith("SCAN"))).toEqual([]);
    });
  });

  it("puts the posts nobody could send in time back in the drafts", async () => {
    const scheduled = { status: "scheduled" } as const;
    await seedPost(d1.client, "cp_1", OURS, { ...scheduled, scheduledAt: MORNING });
    await seedPost(d1.client, "cp_later", OURS, { ...scheduled, scheduledAt: EVENING });
    await seedPost(d1.client, "cp_out", OURS, { scheduledAt: MORNING, status: "out" });
    await seedPost(d1.client, "cp_gone", OURS, {
      ...scheduled,
      discardedAt: MORNING,
      scheduledAt: MORNING,
    });

    await posts().missOverdue(NOON, EVENING);

    const stored = await d1.client.contentPost.findMany({ orderBy: { id: "asc" } });
    expect(stored.map(({ id, missedAt, status }) => [id, status, missedAt])).toEqual([
      ["cp_1", "draft", EVENING],
      ["cp_gone", "scheduled", null],
      ["cp_later", "scheduled", null],
      ["cp_out", "out", null],
    ]);
  });

  it("counts the scheduled posts that are meant for a network", async () => {
    const scheduled = { status: "scheduled" } as const;
    await seedPost(d1.client, "cp_1", OURS, scheduled);
    await seedPost(d1.client, "cp_2", OURS, scheduled);
    await seedPost(d1.client, "cp_draft", OURS);
    await seedPost(d1.client, "cp_gone", OURS, { ...scheduled, discardedAt: NOON });
    await d1.client.contentVersion.createMany({
      data: ["cp_1", "cp_2", "cp_draft", "cp_gone"].map((postId) => ({
        isIncluded: postId !== "cp_2",
        network: "x" as const,
        postId,
        writingStartedAt: MORNING,
      })),
    });

    await expect(posts().countScheduledFor("x", "t_1")).resolves.toBe(1);
    await expect(posts().countScheduledFor("linkedin", "t_1")).resolves.toBe(0);
    await expect(posts().countScheduledFor("x", "t_2")).resolves.toBe(0);
  });

  it("returns a post to the drafts only when no version of it was sent", async () => {
    for (const id of ["cp_1", "cp_2", "cp_sent"]) {
      await seedPost(d1.client, id, OURS, { scheduledAt: NOON, status: "out" });
      await d1.client.contentVersion.create({
        data: { network: "x", postId: id, writingStartedAt: MORNING },
      });
    }
    await d1.client.contentVersion.updateMany({
      where: { postId: "cp_sent" },
      data: { state: "failed" },
    });
    const drafts = async () =>
      (await d1.client.contentPost.findMany({ where: { status: "draft" } })).map(({ id }) => id);

    await posts().returnUnsentToDrafts("cp_sent");
    await posts().returnUnsentToDrafts("cp_1");
    await expect(drafts()).resolves.toEqual(["cp_1"]);
  });

  it("finds every post that left with nothing on its way, however long ago, and decides it once", async () => {
    for (const id of ["cp_left_out", "cp_new", "cp_sent", "cp_stopped"]) {
      await seedPost(d1.client, id, OURS, { status: "scheduled" });
      await d1.client.contentVersion.create({
        data: { network: "x", postId: id, writingStartedAt: MORNING },
      });
      await posts().publish({ id, organizationId: "t_1" }, id === "cp_new" ? EVENING : MORNING);
    }
    await seedPost(d1.client, "cp_draft", OURS);
    await posts().markUndecided("cp_draft", MORNING);
    const setState = async (postId: string, state: "idle" | "sending") =>
      d1.client.contentVersion.updateMany({ where: { postId }, data: { state } });
    const stored = async () =>
      (await d1.client.contentPost.findMany({ orderBy: { id: "asc" } })).map(
        ({ id, status, undecidedSince }) => [id, status, undecidedSince],
      );
    await setState("cp_left_out", "sending");
    await setState("cp_sent", "sending");

    await posts().decideUndecided(NOON);
    await expect(stored()).resolves.toEqual([
      ["cp_draft", "draft", null],
      ["cp_left_out", "out", null],
      ["cp_new", "out", EVENING],
      ["cp_sent", "out", null],
      ["cp_stopped", "draft", null],
    ]);

    await posts().markUndecided("cp_left_out", TOMORROW);
    await setState("cp_left_out", "idle");
    await posts().decideUndecided(TOMORROW);
    await expect(stored()).resolves.toEqual([
      ["cp_draft", "draft", null],
      ["cp_left_out", "draft", null],
      ["cp_new", "draft", null],
      ["cp_sent", "out", null],
      ["cp_stopped", "draft", null],
    ]);
  });

  it("reads only the undecided posts to decide them", async () => {
    const plans = await readPlans(d1, async () => posts().decideUndecided(NOON), "UPDATE");

    expect(plans).toHaveLength(2);
    expect(plans.flat().filter((step) => step.startsWith("SCAN"))).toEqual([]);
  });

  it("discards a post, keeps its versions for a restore, and leaves other organizations' alone", async () => {
    await seedPost(d1.client, "cp_1", OURS);
    await d1.client.contentVersion.create({
      data: { network: "x", postId: "cp_1", text: "Kept", writingStartedAt: MORNING },
    });
    const mine = { id: "cp_1", organizationId: "t_1" };
    const theirs = { id: "cp_1", organizationId: "t_2" };

    await expect(posts().discard(theirs, NOON)).resolves.toBe(false);
    await expect(posts().discard(mine, NOON)).resolves.toBe(true);
    await expect(posts().discard(mine, EVENING)).resolves.toBe(false);
    await expect(posts().findOfOrganization(mine)).resolves.toBeNull();
    await expect(posts().findById("cp_1")).resolves.toMatchObject({ discardedAt: NOON });

    await expect(posts().restore(theirs, MORNING)).resolves.toBe(false);
    await expect(posts().findOfOrganization(mine)).resolves.toBeNull();
    await expect(posts().restore(mine, NOON)).resolves.toBe(false);
    await expect(posts().restore(mine, MORNING)).resolves.toBe(true);
    await expect(posts().findOfOrganization(mine)).resolves.toMatchObject({
      versions: [{ text: "Kept" }],
    });
  });

  it("discards a post that is out only while none of its versions may be out", async () => {
    await seedPost(d1.client, "cp_1", OURS, { status: "out" });
    await d1.client.contentVersion.createMany({
      data: [
        { network: "linkedin", postId: "cp_1", state: "failed", writingStartedAt: MORNING },
        { network: "x", postId: "cp_1", writingStartedAt: MORNING },
      ],
    });
    const mine = { id: "cp_1", organizationId: "t_1" };

    for (const state of ["posted", "sending", "unsure"] as const) {
      await d1.client.contentVersion.updateMany({ where: { network: "x" }, data: { state } });
      await expect(posts().discard(mine, NOON)).resolves.toBe(false);
    }

    for (const state of ["failed", "idle"] as const) {
      await d1.client.contentVersion.updateMany({ where: { network: "x" }, data: { state } });
      await expect(posts().discard(mine, NOON)).resolves.toBe(true);
      await expect(posts().restore(mine, MORNING)).resolves.toBe(true);
    }

    await expect(posts().findOfOrganization(mine)).resolves.toMatchObject({ status: "out" });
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

  it("keeps the posts that still hold something at AdaptlyPost, unless it was published", async () => {
    const versions = {
      cp_draft: { adaptlyPostId: "ap_1", state: "failed" },
      cp_empty: { adaptlyPostId: null, state: "failed" },
      cp_out: { adaptlyPostId: "ap_2", state: "posted" },
    } as const;

    for (const [postId, version] of Object.entries(versions)) {
      await seedPost(d1.client, postId, OURS, { discardedAt: MORNING });
      await d1.client.contentVersion.createMany({
        data: [
          { ...version, network: "x", postId, writingStartedAt: MORNING },
          { network: "linkedin", postId, writingStartedAt: MORNING },
        ],
      });
    }

    await posts().deleteDiscarded(NOON);
    await expect(storedIds()).resolves.toEqual(["cp_draft"]);
    await d1.client.organization.update({ where: { id: "t_1" }, data: { deletedAt: NOON } });
    await posts().deleteOfDeletedOrganization("t_1");
    await expect(storedIds()).resolves.toEqual(["cp_draft"]);
    const { id: versionId } = await d1.client.contentVersion.findFirstOrThrow({
      where: { postId: "cp_draft" },
    });
    await d1.client.contentOldPost.create({ data: { id: "ap_3", versionId } });
    await d1.client.contentVersion.updateMany({ data: { adaptlyPostId: null } });
    await posts().deleteOfDeletedOrganization("t_1");
    await posts().deleteDiscarded(NOON);
    await expect(storedIds()).resolves.toEqual(["cp_draft"]);
    await d1.client.contentOldPost.deleteMany();
    await posts().deleteOfDeletedOrganization("t_1");
    await expect(storedIds()).resolves.toEqual([]);
  });
});
