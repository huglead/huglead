import type { ContentNetwork, ContentPost, Prisma } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { ContentPostDto, ContentPostSummaryDto } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { setUpAdaptlyPost } from "../helpers/content-accounts.js";
import { batchOf, delivery } from "../helpers/engine-batch.js";
import type { FakeAdaptlyAccount, FakeAdaptlyPost } from "../helpers/fake-adaptlypost.js";
import { routeFetch } from "../helpers/fetch-routes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient } from "../helpers/session-client.js";

const { mockGetSession, mockReportError } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { sendDuePosts } = await import("../../src/engine/content-posts/due-posts.js");
const { connectAtFake, seedPost, seedStory } = await import("../helpers/content-posts.js");

const web = sessionClient(app, mockGetSession);

const NOW = new Date("2027-01-12T09:00:00.000Z");
const TOMORROW = "2027-01-13T10:00:00.000Z";
const FLAGS_URL = "https://eu.i.posthog.com/flags?v=2";
const WORDS = {
  linkedin: "The clock stays four minutes wrong.",
  x: "Four minutes wrong, for good.",
};
const ALREADY_OUT = [httpStatus.CONFLICT, errors.CONTENT_ALREADY_OUT];

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;
let accounts: Record<ContentNetwork, FakeAdaptlyAccount>;

async function callContent(method: string, path = "", body?: unknown): Promise<Response> {
  const { member, organizationId } = organization;
  const response = await web(
    member,
    method,
    `/organizations/${organizationId}/content${path}`,
    body,
  );
  await settleBackgroundWork();

  return response;
}

async function call(method: string, path = "", body?: unknown): Promise<Response> {
  return callContent(method, `/posts${path}`, body);
}

async function dataOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(httpStatus.OK);
  return Object(await response.json()).data;
}

async function refusalOf(response: Response): Promise<unknown> {
  return [response.status, Object(await response.json()).message];
}

async function read(id: string): Promise<ContentPostDto> {
  return Object(await dataOf(await call("GET", `/${id}`)));
}

async function listed(id: string): Promise<ContentPostSummaryDto | undefined> {
  const posts: ContentPostSummaryDto[] = Object(await dataOf(await call("GET")));
  return posts.find((post) => post.id === id);
}

async function draft(
  texts: Partial<Record<ContentNetwork, string | null>> = WORDS,
  data: Partial<Prisma.ContentPostUncheckedCreateInput> = {},
): Promise<ContentPost> {
  return seedPost(organization.organizationId, texts, data);
}

async function schedule(id: string, scheduledAt = TOMORROW): Promise<Response> {
  return call("POST", `/${id}/schedule`, { scheduledAt });
}

async function unschedule(id: string): Promise<Response> {
  return call("POST", `/${id}/unschedule`);
}

async function scheduled(
  texts: Partial<Record<ContentNetwork, string | null>> = WORDS,
  scheduledAt = TOMORROW,
): Promise<string> {
  const { id } = await draft(texts);
  await dataOf(await schedule(id, scheduledAt));

  return id;
}

async function runCron(): Promise<void> {
  await sendDuePosts();
  await settleBackgroundWork();
  const jobs = sentJobs.splice(0);
  await consumeEngineBatch(batchOf(...jobs.map((job) => delivery(randomUUID(), job))));
  adaptlyPost.finishPosts();
}

async function runCronAt(at: string, late = 0): Promise<void> {
  vi.setSystemTime(new Date(at).getTime() + late);
  await runCron();
}

function liveTexts(): string[] {
  return adaptlyPost.posts.live.map(({ text }) => text).toSorted();
}

async function switchTo(isOn: boolean): Promise<unknown> {
  return dataOf(await callContent("PATCH", "", { isOn }));
}

async function setConnected(network: ContentNetwork, isConnected: boolean): Promise<void> {
  await prisma.contentAccount.updateMany({
    where: { network, organizationId: organization.organizationId },
    data: { connectedAt: isConnected ? new Date() : null },
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockReportError.mockClear();
  sentJobs.length = 0;
  adaptlyPost = setUpAdaptlyPost();
  organization = await seedPaidOrganization();
  accounts = {
    linkedin: await connectAtFake(adaptlyPost, organization, "linkedin"),
    x: await connectAtFake(adaptlyPost, organization, "x"),
  };
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.FEATURE_FLAGS_ON = [];
  env.POSTHOG_KEY = undefined;
  await removeSeededOrganizations();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("scheduling a post (integration)", () => {
  it("waits for its time, then goes out once with the words last saved", async () => {
    const { id } = await draft();

    const waiting: ContentPostDto = Object(await dataOf(await schedule(id)));
    expect(waiting).toMatchObject({ scheduledAt: TOMORROW, status: "scheduled" });
    expect(waiting.versions.map(({ network }) => network)).toEqual(["linkedin", "x"]);
    expect(sentJobs).toEqual([]);
    await dataOf(await call("PATCH", `/${id}/versions/x`, { text: "Said shorter." }));
    await expect(listed(id)).resolves.toMatchObject({ isMissed: false, status: "scheduled" });

    await runCronAt(TOMORROW, -1);
    expect(liveTexts()).toEqual([]);
    await Promise.all([runCronAt(TOMORROW), sendDuePosts()]);
    await runCronAt(TOMORROW, time.FIVE_MINUTES);

    expect(liveTexts()).toEqual(["Said shorter.", WORDS.linkedin]);
    await expect(read(id)).resolves.toMatchObject({ status: "out" });
  });

  it("goes to the accounts it was scheduled for that are still connected", async () => {
    await setConnected("x", false);
    const forLinkedin = await scheduled({ ...WORDS, linkedin: "For LinkedIn" });
    await setConnected("x", true);
    const forBoth = await scheduled({ linkedin: "For both", x: "For both, short" });
    await expect(read(forLinkedin)).resolves.toMatchObject({
      versions: [{ network: "linkedin" }],
    });

    await runCronAt("2027-01-13T09:55:00.000Z");
    await setConnected("linkedin", false);
    await expect(listed(forLinkedin)).resolves.toMatchObject({
      versions: [{ network: "linkedin" }],
    });
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual(["For both, short"]);
    await expect(read(forLinkedin)).resolves.toMatchObject({ status: "scheduled" });

    await setConnected("linkedin", true);
    await runCronAt(TOMORROW, time.FIVE_MINUTES);
    expect(liveTexts()).toEqual(["For LinkedIn", "For both, short"]);
    await expect(read(forBoth)).resolves.toMatchObject({ versions: [{ network: "x" }] });
  });

  it("moves to another time without being scheduled again, for the same networks", async () => {
    await setConnected("x", false);
    const id = await scheduled();
    await setConnected("x", true);

    await expect(dataOf(await schedule(id, "2027-01-20T15:30:00.000Z"))).resolves.toMatchObject({
      scheduledAt: "2027-01-20T15:30:00.000Z",
      status: "scheduled",
      versions: [{ network: "linkedin" }],
    });
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);

    await runCronAt("2027-01-20T15:30:00.000Z");
    expect(liveTexts()).toEqual([WORDS.linkedin]);
  });

  it.each([
    ["a time in the past", "2027-01-12T08:59:59.999Z"],
    ["this moment", NOW.toISOString()],
    ["a time over a year ahead", "2028-01-12T09:00:00.001Z"],
    ["a time without a time zone", "2027-01-13T10:00:00"],
    ["words", "tomorrow"],
  ])("is refused for %s", async (_name, scheduledAt) => {
    const { id } = await draft();

    expect((await schedule(id, scheduledAt)).status).toBe(httpStatus.BAD_REQUEST);
    await expect(read(id)).resolves.toMatchObject({ status: "draft" });
  });

  it("takes a time up to a year ahead", async () => {
    const { id } = await draft();

    await expect(dataOf(await schedule(id, "2028-01-12T09:00:00.000Z"))).resolves.toMatchObject({
      status: "scheduled",
    });
  });

  it("is refused for everything that a post can't go out with", async () => {
    const refusal = async (texts?: Partial<Record<ContentNetwork, string | null>>) =>
      refusalOf(await schedule((await draft(texts)).id));
    const notReady = [httpStatus.CONFLICT, errors.CONTENT_NOT_READY];

    await expect(refusal({ linkedin: WORDS.linkedin, x: " " })).resolves.toEqual(notReady);
    await expect(refusal({ x: "a".repeat(281) })).resolves.toEqual(notReady);
    await expect(refusal({ linkedin: WORDS.linkedin, x: null })).resolves.toEqual(notReady);
    await expect(refusal({})).resolves.toEqual(notReady);

    await switchTo(false);
    await expect(refusal()).resolves.toEqual([httpStatus.CONFLICT, errors.CONTENT_OFF]);
    await switchTo(true);
    await setConnected("linkedin", false);
    await setConnected("x", false);
    await expect(refusal()).resolves.toEqual([
      httpStatus.CONFLICT,
      errors.CONTENT_ACCOUNT_REQUIRED,
    ]);
  });

  it("goes out right away to the networks it was scheduled for", async () => {
    await setConnected("x", false);
    const id = await scheduled();
    await setConnected("x", true);

    await dataOf(await call("POST", `/${id}/publish`));
    await runCron();
    expect(liveTexts()).toEqual([WORDS.linkedin]);

    await setConnected("linkedin", false);
    const { id: other } = await draft();
    await dataOf(await schedule(other));
    await setConnected("x", false);
    await setConnected("linkedin", true);
    await expect(refusalOf(await call("POST", `/${other}/publish`))).resolves.toEqual([
      httpStatus.CONFLICT,
      errors.CONTENT_ACCOUNT_REQUIRED,
    ]);
  });

  it("belongs to its own organization, and to people with the flag", async () => {
    const other = await seedPaidOrganization();
    const theirs = await seedPost(other.organizationId, WORDS, {
      scheduledAt: new Date(TOMORROW),
      status: "scheduled",
    });
    const mine = await scheduled();

    expect((await schedule(theirs.id)).status).toBe(httpStatus.NOT_FOUND);
    expect((await unschedule(theirs.id)).status).toBe(httpStatus.NOT_FOUND);
    await expect(repositories.contentPost.findById(theirs.id)).resolves.toMatchObject({
      status: "scheduled",
    });

    env.FEATURE_FLAGS_ON = [];
    expect((await schedule(mine)).status).toBe(httpStatus.NOT_FOUND);
    expect((await unschedule(mine)).status).toBe(httpStatus.NOT_FOUND);
    expect((await callContent("PATCH", "", { isOn: false })).status).toBe(httpStatus.NOT_FOUND);
  });
});

describe("taking a scheduled post back (integration)", () => {
  it("makes it a draft with the time it had, also when it already is one", async () => {
    const id = await scheduled();

    await expect(dataOf(await unschedule(id))).resolves.toMatchObject({
      scheduledAt: TOMORROW,
      status: "draft",
    });
    await expect(dataOf(await unschedule(id))).resolves.toMatchObject({ status: "draft" });
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);
  });

  it("is too late once it has begun to go out, like every other change", async () => {
    const id = await scheduled();
    vi.setSystemTime(new Date(TOMORROW));
    await sendDuePosts();

    for (const refused of [
      await unschedule(id),
      await schedule(id, "2027-01-20T15:30:00.000Z"),
      await call("PATCH", `/${id}/versions/x`, { text: "Too late" }),
      await call("DELETE", `/${id}`),
      await call("POST", `/${id}/publish`),
    ]) {
      await expect(refusalOf(refused)).resolves.toEqual(ALREADY_OUT);
    }
  });

  it("is too late when the post leaves between looking and scheduling", async () => {
    const id = await scheduled();
    const { contentPost } = repositories;
    const move = contentPost.schedule.bind(contentPost);
    vi.spyOn(contentPost, "schedule").mockImplementationOnce(async (...input) => {
      vi.setSystemTime(new Date(TOMORROW));
      await sendDuePosts();
      return move(...input);
    });

    await expect(refusalOf(await schedule(id, "2027-01-20T15:30:00.000Z"))).resolves.toEqual(
      ALREADY_OUT,
    );
  });

  it("holds a discarded post, and Undo brings it back scheduled", async () => {
    const id = await scheduled();
    await dataOf(await call("DELETE", `/${id}`));
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);

    await dataOf(await call("POST", `/${id}/restore`));
    await expect(read(id)).resolves.toMatchObject({ scheduledAt: TOMORROW, status: "scheduled" });
    await runCronAt(TOMORROW, time.FIVE_MINUTES);
    expect(liveTexts()).toHaveLength(2);
  });
});

describe("a scheduled post that may not go out (integration)", () => {
  const flags = (answer: () => Promise<Response>) => {
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = "phc_test";
    routeFetch(FLAGS_URL, answer);
  };
  const flagIsOn = () => {
    env.FEATURE_FLAGS_ON = ["free-content"];
  };
  const membership = () => ({
    organizationId_userId: {
      organizationId: organization.organizationId,
      userId: organization.member.id,
    },
  });

  it.each([
    {
      end: async () => switchTo(true),
      name: "the switch is off",
      start: async () => switchTo(false),
    },
    {
      end: async () => setConnected("x", true),
      name: "no account is connected",
      start: async () => {
        await setConnected("linkedin", false);
        await setConnected("x", false);
      },
    },
    {
      end: async () => flagIsOn(),
      name: "the flag is off for the person who scheduled it",
      start: async () => {
        flags(async () => Response.json({ flags: {} }));
      },
    },
    {
      end: async () => flagIsOn(),
      name: "PostHog can't be asked",
      start: async () => {
        flags(async () => Promise.reject(new TypeError("fetch failed")));
      },
    },
    {
      end: async () =>
        prisma.organizationMember.create({
          data: { ...membership().organizationId_userId, role: "member" },
        }),
      name: "the person who scheduled it left",
      start: async () => prisma.organizationMember.delete({ where: membership() }),
    },
    {
      end: async () =>
        prisma.organizationSubscription.update({
          where: { organizationId: organization.organizationId },
          data: { status: "active" },
        }),
      name: "the organization has no plan",
      start: async () => endPlan(organization),
    },
  ])("waits while $name, and goes out within the hour", async ({ end, start }) => {
    const id = await scheduled({ x: WORDS.x });
    const status = async () => (await repositories.contentPost.findById(id))?.status;
    await start();

    await runCronAt(TOMORROW);
    await runCronAt(TOMORROW, 55 * time.ONE_MINUTE);
    expect(liveTexts()).toEqual([]);
    await expect(status()).resolves.toBe("scheduled");

    await end();
    await runCronAt(TOMORROW, time.ONE_HOUR);
    expect(liveTexts()).toEqual([WORDS.x]);
    await expect(status()).resolves.toBe("out");
  });

  it("is back in the drafts an hour after its time, so nothing goes out in a burst", async () => {
    const [first, second] = [await scheduled(), await scheduled()];
    await switchTo(false);
    await runCronAt(TOMORROW, time.ONE_HOUR);
    await switchTo(true);
    await runCronAt(TOMORROW, time.ONE_HOUR + time.FIVE_MINUTES);

    expect(liveTexts()).toEqual([]);
    await expect(listed(first)).resolves.toMatchObject({ isMissed: true, status: "draft" });
    await expect(listed(second)).resolves.toMatchObject({ isMissed: true, status: "draft" });

    await dataOf(await schedule(first, "2027-01-14T10:00:00.000Z"));
    await expect(listed(first)).resolves.toMatchObject({ isMissed: false, status: "scheduled" });
    await dataOf(await call("POST", `/${second}/publish`));
    await expect(listed(second)).resolves.toMatchObject({ isMissed: false, status: "out" });
  });

  it("is back in the drafts when the cron job didn't run for hours", async () => {
    const id = await scheduled();
    await runCronAt(TOMORROW, 3 * time.ONE_HOUR);

    expect(liveTexts()).toEqual([]);
    await expect(listed(id)).resolves.toMatchObject({ isMissed: true, status: "draft" });
  });

  it("waits while a version is too long or being written, and goes out when it isn't", async () => {
    const tooLong = await scheduled();
    await call("PATCH", `/${tooLong}/versions/x`, { text: "a".repeat(281) });
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);

    await call("PATCH", `/${tooLong}/versions/x`, { text: "Shorter" });
    await prisma.contentVersion.updateMany({
      where: { network: "linkedin", postId: tooLong },
      data: { writing: "writing", writingStartedAt: new Date() },
    });
    await runCronAt(TOMORROW, time.ONE_MINUTE);
    expect(liveTexts()).toEqual([]);

    await prisma.contentVersion.updateMany({
      where: { network: "linkedin", postId: tooLong },
      data: { writing: "failed" },
    });
    await runCronAt(TOMORROW, time.FIVE_MINUTES);
    expect(liveTexts()).toEqual(["Shorter"]);
  });

  it("has missed its time when its last account goes the moment it leaves", async () => {
    const id = await scheduled({ x: WORDS.x });
    vi.setSystemTime(new Date(TOMORROW));
    await sendDuePosts();
    await setConnected("x", false);
    await runCronAt(TOMORROW, time.ONE_MINUTE);

    expect(liveTexts()).toEqual([]);
    await expect(listed(id)).resolves.toMatchObject({ isMissed: true, status: "draft" });
  });

  it("goes to the networks that work when one is signed out", async () => {
    const id = await scheduled();
    adaptlyPost.signOut(accounts.linkedin.id);
    await prisma.contentAccount.updateMany({
      where: { network: "linkedin", organizationId: organization.organizationId },
      data: { status: "signed_out" },
    });

    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([WORDS.x]);
    await expect(read(id)).resolves.toMatchObject({
      versions: [{ failure: "signed_out", network: "linkedin", state: "not_sent" }, {}],
    });
  });

  it("doesn't hold up the others when it fails, and is asked again", async () => {
    await scheduled({ x: "First" });
    await scheduled({ x: "Second" });
    const failure = new Error("D1 is away");
    vi.spyOn(repositories.contentPost, "leave").mockRejectedValueOnce(failure);

    await runCronAt(TOMORROW);
    expect(liveTexts()).toHaveLength(1);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(failure, {
      extra: { phase: "content_due_post", postId: expect.any(String) },
    });

    await runCronAt(TOMORROW, time.FIVE_MINUTES);
    expect(liveTexts()).toEqual(["First", "Second"]);
  });

  it("is nobody's when it was deleted after it was found due", async () => {
    const id = await scheduled();
    const { contentPost } = repositories;
    const listDue = contentPost.listDue.bind(contentPost);
    vi.spyOn(contentPost, "listDue").mockImplementationOnce(async (...input) => {
      const due = await listDue(...input);
      await prisma.contentPost.delete({ where: { id } });
      return due;
    });

    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
  });
});

describe("the switch of an organization (integration)", () => {
  it("is turned off and on by a member, and stops writing and sending", async () => {
    const { id } = await draft();
    const { id: storyId } = await seedStory(organization.organizationId);
    const off = [httpStatus.CONFLICT, errors.CONTENT_OFF];

    await expect(switchTo(false)).resolves.toMatchObject({
      accounts: [{ network: "linkedin" }, { network: "x" }],
      draftCount: 1,
      isOn: false,
    });
    await expect(
      refusalOf(await call("POST", "", { scheduledAt: TOMORROW, storyId })),
    ).resolves.toEqual(off);
    await expect(refusalOf(await call("POST", `/${id}/publish`))).resolves.toEqual(off);
    await dataOf(await call("PATCH", `/${id}/versions/x`, { text: "Still edited" }));
    await dataOf(await call("DELETE", `/${id}`));
    await dataOf(await call("POST", `/${id}/restore`));

    await expect(switchTo(true)).resolves.toMatchObject({ isOn: true });
    await dataOf(await call("POST", `/${id}/publish`));
  });

  it("holds a due post when it is turned off between listing and sending it", async () => {
    const id = await scheduled();
    const { contentPost } = repositories;
    const leave = contentPost.leave.bind(contentPost);
    vi.spyOn(contentPost, "leave").mockImplementationOnce(async (...input) => {
      await switchTo(false);
      return leave(...input);
    });

    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual([]);
    await expect(read(id)).resolves.toMatchObject({ scheduledAt: TOMORROW, status: "scheduled" });

    await switchTo(true);
    await runCronAt(TOMORROW, time.FIVE_MINUTES);
    expect(liveTexts()).toHaveLength(2);
  });

  it("lets a post that is on its way finish", async () => {
    const { id } = await draft();
    await dataOf(await call("POST", `/${id}/publish`));
    await switchTo(false);
    await runCron();

    expect(liveTexts()).toHaveLength(2);
  });

  it("takes only yes or no", async () => {
    expect((await callContent("PATCH", "", { isOn: "off" })).status).toBe(httpStatus.BAD_REQUEST);
  });
});

describe("disconnecting an account with scheduled posts (integration)", () => {
  it("says how many won't go there, and they still go to the other", async () => {
    await scheduled();
    await scheduled({ linkedin: "For LinkedIn" });
    await draft();
    const { id } = await prisma.contentAccount.findFirstOrThrow({
      where: { network: "x", organizationId: organization.organizationId },
    });

    await expect(dataOf(await callContent("DELETE", `/accounts/${id}`))).resolves.toEqual({
      scheduledPosts: 1,
    });
    await runCronAt(TOMORROW);
    expect(liveTexts()).toEqual(["For LinkedIn", WORDS.linkedin].toSorted());
  });
});
