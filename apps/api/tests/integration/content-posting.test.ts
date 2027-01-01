import type { ContentNetwork, ContentPost, Prisma } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { ContentPostDto, ContentPostSummaryDto } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { failNextSend, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { deliverAdaptlyPostEvent, setUpAdaptlyPost } from "../helpers/content-accounts.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import type { FakePost, FakeRefusals } from "../helpers/fake-adaptlypost-posts.js";
import type {
  FakeAdaptlyAccount,
  FakeAdaptlyPost,
  FakeOperation,
} from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient } from "../helpers/session-client.js";

const { mockGetSession, mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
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
  reportMessage: mockReportMessage,
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { checkUnconfirmedPosts, checkUnsurePosts } =
  await import("../../src/engine/content-posts/unconfirmed-posts.js");
const { deleteContentOf, deleteDiscardedPosts } = await import("../../src/engine/news/cleanup.js");
const { storageService } = await import("../../src/services/storage.service.js");
const { connectAtFake, seedPost, seedStory } = await import("../helpers/content-posts.js");

const web = sessionClient(app, mockGetSession);

const WORDS = {
  linkedin: "The clock stays four minutes wrong.",
  x: "Four minutes wrong, for good.",
};
const STOPPED = new Error("The worker stopped");
const ASKED_AGAIN_AFTER_MS = time.FIVE_MINUTES + time.ONE_MINUTE;

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;
let accounts: Record<ContentNetwork, FakeAdaptlyAccount>;

async function call(method: string, path = "", body?: unknown): Promise<Response> {
  const { member, organizationId } = organization;
  const response = await web(
    member,
    method,
    `/organizations/${organizationId}/content/posts${path}`,
    body,
  );
  await settleBackgroundWork();

  return response;
}

async function dataOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(httpStatus.OK);
  return Object(await response.json()).data;
}

async function refusalOf(response: Response): Promise<unknown> {
  return [response.status, Object(await response.json()).message];
}

const refused = (message: string) => [httpStatus.CONFLICT, message];

async function read(id: string): Promise<ContentPostDto> {
  return Object(await dataOf(await call("GET", `/${id}`)));
}

async function listed(id: string): Promise<ContentPostSummaryDto | undefined> {
  const posts: ContentPostSummaryDto[] = Object(await dataOf(await call("GET")));
  return posts.find((post) => post.id === id);
}

function statesOf({ versions }: Pick<ContentPostDto, "versions">): Record<string, string> {
  return Object.fromEntries(versions.map(({ network, state }) => [network, state]));
}

async function versionOf(id: string, wanted: ContentNetwork) {
  return (await read(id)).versions.find(({ network }) => network === wanted);
}

async function states(id: string): Promise<Record<string, string>> {
  return statesOf(await read(id));
}

async function draft(
  texts: Partial<Record<ContentNetwork, string | null>> = WORDS,
  data: Partial<Prisma.ContentPostUncheckedCreateInput> = {},
): Promise<ContentPost> {
  return seedPost(organization.organizationId, texts, data);
}

async function publish(id: string): Promise<Response> {
  return call("POST", `/${id}/publish`);
}

async function sendAgain(id: string, network: ContentNetwork = "linkedin"): Promise<Response> {
  return call("POST", `/${id}/versions/${network}/send`);
}

async function run(jobs: readonly EngineMessage[]): Promise<EngineMessage[]> {
  const deliveries = jobs.map((job) => ({ id: randomUUID(), job }));
  await consumeEngineBatch(batchOf(...deliveries.map(({ id, job }) => delivery(id, job))));
  await settleBackgroundWork();

  return deliveries.filter(({ id }) => outcomes.get(id) !== "acknowledged").map(({ job }) => job);
}

async function runJobs(): Promise<EngineMessage[]> {
  return run(sentJobs.splice(0));
}

async function runUntilTaken(): Promise<void> {
  for (let jobs = await runJobs(); jobs.length > 0; jobs = await run(jobs)) {
    pass(time.THIRTY_SECONDS);
  }
}

async function networksAnswer(refusals?: FakeRefusals): Promise<void> {
  for (const event of adaptlyPost.finishPosts(refusals)) {
    const response = await deliverAdaptlyPostEvent(app, event);
    expect(response.status).toBe(httpStatus.OK);
  }

  await runJobs();
}

async function runCron(): Promise<void> {
  await checkUnconfirmedPosts();
  await runUntilTaken();
}

async function sentWhile(
  isSentAgain: boolean,
  operation: FakeOperation,
  happen: () => Promise<void>,
): Promise<string> {
  const { id } = await draft({ x: WORDS.x });

  if (isSentAgain) {
    await publish(id);
    await runJobs();
    await networksAnswer({ TWITTER: "No." });
  }

  adaptlyPost.answerNext(operation, async (next) => {
    await happen();
    await next();
    return undefined;
  });
  await dataOf(await (isSentAgain ? sendAgain(id, "x") : publish(id)));
  await runJobs();
  await networksAnswer();

  return id;
}

async function published(texts: Partial<typeof WORDS> = WORDS): Promise<string> {
  const { id } = await draft(texts);
  await dataOf(await publish(id));
  await runUntilTaken();

  return id;
}

function atAdaptlyPost(): FakePost[] {
  return [...adaptlyPost.posts.stored.values()];
}

function liveTexts(): string[] {
  return adaptlyPost.posts.live.map(({ text }) => text).toSorted();
}

function asked(method: string, path: RegExp): Request[] {
  return adaptlyPost.requests.filter(
    (request) => request.method === method && path.test(request.url),
  );
}

function refuseTimes(times: number, operation: FakeOperation): void {
  for (let turn = 0; turn < times; turn += 1) {
    adaptlyPost.refuseNext(operation);
  }
}

function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function disconnect(network: ContentNetwork): Promise<void> {
  await prisma.contentAccount.updateMany({
    where: { network, organizationId: organization.organizationId },
    data: { connectedAt: null, removedAt: new Date() },
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  sentJobs.length = 0;
  adaptlyPost = setUpAdaptlyPost();
  organization = await seedPaidOrganization();
  accounts = {
    linkedin: await connectAtFake(adaptlyPost, organization, "linkedin"),
    x: await connectAtFake(adaptlyPost, organization, "x"),
  };
  pass(time.ONE_SECOND);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("posting a draft (integration)", () => {
  it("sends each network its last saved text, and ends as posted with a link to each", async () => {
    const { id, storyId } = await draft();
    const story = await prisma.newsStory.findUniqueOrThrow({ where: { id: storyId } });
    await dataOf(await call("PATCH", `/${id}/versions/x`, { text: "Said shorter." }));
    pass(time.ONE_HOUR);

    const leaving: ContentPostDto = Object(await dataOf(await publish(id)));
    expect(leaving).toMatchObject({ scheduledAt: new Date().toISOString(), status: "out" });
    expect(statesOf(leaving)).toEqual({ linkedin: "sending", x: "sending" });
    await expect(runJobs()).resolves.toEqual([]);
    await expect(states(id)).resolves.toEqual({ linkedin: "sending", x: "sending" });
    expect(sentJobs).toEqual([]);

    await networksAnswer();
    expect(adaptlyPost.posts.live).toHaveLength(2);
    expect(adaptlyPost.posts.live).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountId: accounts.linkedin.id,
          link: story.url,
          text: WORDS.linkedin,
        }),
        expect.objectContaining({ accountId: accounts.x.id, link: null, text: "Said shorter." }),
      ]),
    );
    await expect(read(id)).resolves.toMatchObject({
      versions: [
        {
          failure: null,
          postUrl: expect.stringContaining("https://www.linkedin.com/"),
          state: "posted",
        },
        { failure: null, postUrl: expect.stringContaining("https://x.com/"), state: "posted" },
      ],
    });
    await expect(listed(id)).resolves.toMatchObject({ status: "out", words: WORDS.linkedin });
    expect(mockReportError).not.toHaveBeenCalled();
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it("carries no link when it is off, and names nobody", async () => {
    const { id } = await draft(WORDS, { hasStoryLink: false });
    await publish(id);
    await runJobs();
    await networksAnswer();

    expect(adaptlyPost.posts.live.map(({ link }) => link)).toEqual([null, null]);
    const bodies = await Promise.all(asked("POST", /social-posts/).map((one) => one.text()));
    const { organizationId, owner } = organization;
    expect(bodies).toHaveLength(4);

    for (const secret of [organizationId, owner.email, "Roster", id]) {
      expect(bodies.join()).not.toContain(secret);
    }

    expect(JSON.stringify([await read(id), await listed(id)])).not.toMatch(
      new RegExp([...adaptlyPost.posts.stored.keys(), accounts.x.id].join("|")),
    );
  });

  it("leaves out a network that couldn't be written or isn't connected", async () => {
    const { id } = await draft({ linkedin: WORDS.linkedin });
    await prisma.contentVersion.create({
      data: { network: "x", postId: id, writing: "failed", writingStartedAt: new Date() },
    });

    await dataOf(await publish(id));
    await runJobs();
    await networksAnswer();
    await expect(states(id)).resolves.toEqual({ linkedin: "posted" });
    expect(liveTexts()).toEqual([WORDS.linkedin]);

    await disconnect("linkedin");
    await expect(states(id)).resolves.toEqual({ linkedin: "posted" });
    const { id: other } = await draft();
    await dataOf(await publish(other));
    await expect(states(other)).resolves.toEqual({ x: "sending" });
  });

  it.each<[string, Partial<Record<ContentNetwork, string | null>>]>([
    ["empty", { linkedin: " \n ", x: WORDS.x }],
    ["over 280 on X", { linkedin: WORDS.linkedin, x: "a".repeat(281) }],
    ["still being written", { linkedin: WORDS.linkedin, x: null }],
    ["nothing at all", {}],
  ])("sends nothing when a version is %s, and the draft stays", async (_name, texts) => {
    const { id, scheduledAt } = await draft(texts);

    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_NOT_READY));
    await expect(read(id)).resolves.toMatchObject({
      scheduledAt: scheduledAt.toISOString(),
      status: "draft",
    });
    expect(sentJobs).toEqual([]);
  });

  it("sends nothing while the switch is off or no account is connected", async () => {
    const { organizationId } = organization;
    const { id } = await draft();
    await prisma.contentSettings.create({ data: { isOn: false, organizationId } });
    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_OFF));

    await prisma.contentSettings.update({ where: { organizationId }, data: { isOn: true } });
    await disconnect("linkedin");
    await disconnect("x");
    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_ACCOUNT_REQUIRED));
    expect(sentJobs).toEqual([]);
  });

  it("sends nothing when the switch goes off at the moment of a press", async () => {
    const { organizationId } = organization;
    const { contentPost, contentSettings, contentVersion } = repositories;
    const press = contentPost.publish.bind(contentPost);
    const pressAgain = contentVersion.sendAgain.bind(contentVersion);
    const { id } = await draft();
    vi.spyOn(contentPost, "publish").mockImplementationOnce(async (...input) => {
      await contentSettings.setOn({ isOn: false, organizationId });
      return press(...input);
    });
    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_OFF));
    await expect(read(id)).resolves.toMatchObject({ status: "draft" });

    await contentSettings.setOn({ isOn: true, organizationId });
    await dataOf(await publish(id));
    await runJobs();
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
    vi.spyOn(contentVersion, "sendAgain").mockImplementationOnce(async (...input) => {
      await contentSettings.setOn({ isOn: false, organizationId });
      return pressAgain(...input);
    });
    expect(await refusalOf(await sendAgain(id))).toEqual(refused(errors.CONTENT_OFF));
    await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: "not_sent" });
    expect(sentJobs).toEqual([]);
  });

  it("sends once when it is pressed twice at the same moment", async () => {
    const { id } = await draft();
    const answers = await Promise.all([publish(id), publish(id), publish(id)]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
      httpStatus.CONFLICT,
    ]);
    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_ALREADY_OUT));
    await runJobs();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
  });

  it("goes back to the drafts when its versions can't be started", async () => {
    const { id } = await draft();
    vi.spyOn(repositories.contentVersion, "startSending").mockResolvedValueOnce(false);
    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_NOT_READY));

    await expect(states(id)).resolves.toEqual({ linkedin: "ready", x: "ready" });
  });

  it("goes back to the drafts by the cron job when the worker stopped in the press", async () => {
    const { id } = await draft();
    vi.spyOn(repositories.contentVersion, "startSending").mockRejectedValueOnce(STOPPED);
    vi.spyOn(repositories.contentPost, "returnUnsentToDrafts").mockRejectedValueOnce(STOPPED);
    expect((await publish(id)).status).toBe(httpStatus.INTERNAL_SERVER_ERROR);

    await runCron();
    await expect(read(id)).resolves.toMatchObject({ status: "out", versions: [] });
    pass(time.ONE_WEEK);
    await runCron();
    await expect(states(id)).resolves.toEqual({ linkedin: "ready", x: "ready" });
  });
});

describe("a version whose answers get lost (integration)", () => {
  it.each<[string, () => void]>([
    ["creating", () => adaptlyPost.loseNextAnswer("POST social-posts")],
    ["publishing", () => adaptlyPost.loseNextAnswer("POST publish")],
    ["creating, before it was read", () => adaptlyPost.refuseNext("POST social-posts")],
    ["publishing, before it was read", () => adaptlyPost.refuseNext("POST publish")],
    [
      "reading",
      () => {
        adaptlyPost.loseNextAnswer("POST publish");
        adaptlyPost.refuseNext("GET social-posts");
      },
    ],
  ])("goes out once when the answer to %s is lost", async (_name, lose) => {
    lose();
    const id = await published({ linkedin: WORDS.linkedin, x: WORDS.x });
    adaptlyPost.finishPosts();
    pass(ASKED_AGAIN_AFTER_MS);
    await runCron();
    adaptlyPost.finishPosts();
    pass(time.TWO_MINUTES + 1);
    await runCron();

    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "posted" });
  });

  it("asks again to publish the same post only after five minutes", async () => {
    adaptlyPost.refuseNext("POST publish");
    adaptlyPost.refuseNext("POST publish");
    await published();
    pass(4 * time.ONE_MINUTE);
    await runCron();
    expect(asked("POST", /publish$/)).toHaveLength(2);

    pass(time.ONE_MINUTE);
    await runCron();
    expect(new Set(asked("POST", /publish$/).map(({ url }) => url)).size).toBe(2);
    expect(asked("POST", /publish$/)).toHaveLength(4);
    expect(atAdaptlyPost()).toHaveLength(2);
  });

  it("publishes once when two jobs of the same version cross", async () => {
    const { id } = await draft();
    await publish(id);
    sentJobs.push(...sentJobs, ...sentJobs);
    await runUntilTaken();
    await networksAnswer();

    expect(asked("POST", /publish$/)).toHaveLength(2);
    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "posted" });
  });

  it("asks to publish a stored draft once when two jobs come to it together", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    const jobs = [...sentJobs];
    await runJobs();
    await run([...jobs, ...jobs]);

    expect(asked("POST", /publish$/)).toHaveLength(2);
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x]);
  });

  it("takes nothing from a job of an earlier press that comes back late", async () => {
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    const { promise: started, resolve: start } = Promise.withResolvers<undefined>();
    adaptlyPost.answerNext("POST social-posts", async (next) => {
      start(undefined);
      await held;
      await next();
      return undefined;
    });
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    const late = runJobs();
    await started;
    pass(time.ONE_HOUR + 1);
    await runCron();
    await expect(states(id)).resolves.toEqual({ x: "not_sent" });
    await call("PATCH", `/${id}/versions/x`, { text: "Said later." });
    await sendAgain(id, "x");
    release(undefined);
    await late;
    await runUntilTaken();
    await networksAnswer();

    expect(liveTexts()).toEqual(["Said later."]);
  });

  it("waits as long as AdaptlyPost says when it asks too often", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS, "rate_limited", {
      "Retry-After": "90",
    });
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await consumeEngineBatch(batchOf(delivery("limited", sentJobs.splice(0)[0])));
    expect(outcomes.get("limited")).toEqual({ retryAfterSeconds: 90 });
    await expect(prisma.contentVersion.findFirst({ where: { postId: id } })).resolves.toMatchObject(
      { publishAskedAt: null, state: "sending" },
    );

    pass(time.TWO_MINUTES + 1);
    await runCron();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x]);
    expect(asked("POST", /social-posts$/)).toHaveLength(1);
  });

  it("is sent by the cron job when its job never ran, also while the switch is off", async () => {
    failNextSend(new Error("queue unavailable"));
    const { id } = await draft();
    await dataOf(await publish(id));
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "content_send_enqueue", versionIds: expect.any(Array) },
    });
    await runCron();
    expect(atAdaptlyPost()).toEqual([]);

    await prisma.contentSettings.create({
      data: { isOn: false, organizationId: organization.organizationId },
    });
    pass(time.TWO_MINUTES + 1);
    await runCron();
    adaptlyPost.finishPosts();
    await runCron();
    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "posted" });
  });

  it("fails after an hour without having been published, and can then be sent", async () => {
    refuseTimes(200, "POST publish");
    const id = await published();

    for (let minutes = 0; minutes < 70; minutes += 5) {
      pass(time.FIVE_MINUTES + 1);
      await runCron();
    }

    await expect(versionOf(id, "x")).resolves.toMatchObject({
      failure: "unavailable",
      state: "not_sent",
    });
    adaptlyPost.recover();
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x]);
    await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: "posted" });
  });

  it.each([
    ["never gives a clear answer", 0],
    ["is out of reach", 2],
  ])(
    "is unsure when AdaptlyPost %s for a day, and is never sent again",
    async (_name, failures) => {
      const id = await published();
      pass(time.ONE_DAY - time.TEN_MINUTES);
      await runCron();
      await expect(states(id)).resolves.toEqual({ linkedin: "sending", x: "sending" });
      refuseTimes(failures, "GET social-posts");
      pass(time.TEN_MINUTES + 1);
      await runCron();

      await expect(states(id)).resolves.toEqual({ linkedin: "unsure", x: "unsure" });
      expect(mockReportMessage).toHaveBeenCalledWith(
        "Huglead couldn't find out if a post went out",
        "error",
        { extra: { versionId: expect.any(String) } },
      );
      expect(await refusalOf(await sendAgain(id))).toEqual(refused(errors.CONTENT_ALREADY_OUT));
      expect(await refusalOf(await call("PATCH", `/${id}/versions/x`, { text: "New" }))).toEqual(
        refused(errors.CONTENT_ALREADY_OUT),
      );
    },
  );

  it("still becomes unsure when the cron job didn't run for a week", async () => {
    const id = await published();
    pass(time.ONE_WEEK);
    await runCron();

    await expect(states(id)).resolves.toEqual({ linkedin: "unsure", x: "unsure" });
  });

  it("is unsure when the post is gone, until a late answer clears it up", async () => {
    const id = await published();
    const [linkedin, x] = atAdaptlyPost();
    adaptlyPost.posts.stored.clear();
    pass(time.TWO_MINUTES + 1);
    await checkUnconfirmedPosts();
    const looks = [...sentJobs];
    await run([...looks, ...looks]);
    await run(looks);
    await expect(states(id)).resolves.toEqual({ linkedin: "unsure", x: "unsure" });
    expect(mockReportMessage).toHaveBeenCalledTimes(2);

    for (const post of [linkedin, x]) {
      if (post !== undefined) {
        adaptlyPost.posts.stored.set(post.id, post);
      }
    }

    await networksAnswer({ TWITTER: "You already said that." });
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "not_sent" });
  });
});

describe("a version a network refuses (integration)", () => {
  it("says why, is edited and sent again alone, while the other stays posted", async () => {
    const id = await published();
    const words = `You already said that.\u0007${"!".repeat(300)}`;
    await networksAnswer({ LINKEDIN: words });

    await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: "posted" });
    const failed = await versionOf(id, "linkedin");
    expect(failed).toMatchObject({ failure: "refused", postUrl: null, text: WORDS.linkedin });
    expect(failed?.failureDetail).toHaveLength(200);
    expect(failed?.failureDetail).toMatch(/^You already said that\.!+$/);
    const old = structuredClone(atAdaptlyPost().filter(({ status }) => status === "FAILED"));
    expect(old).toHaveLength(1);

    await dataOf(await call("PATCH", `/${id}/versions/linkedin`, { text: "Said differently." }));
    await dataOf(await call("PATCH", `/${id}`, { hasStoryLink: false }));
    pass(time.ONE_DAY);
    const again: ContentPostDto = Object(await dataOf(await sendAgain(id)));
    expect(statesOf(again)).toEqual({ linkedin: "sending", x: "posted" });
    expect(sentJobs).toHaveLength(1);
    await runJobs();
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x, "Said differently."]);
    expect(adaptlyPost.posts.live.at(-1)?.link).toBeNull();
    expect(atAdaptlyPost().filter(({ status }) => status !== "COMPLETED")).toEqual(old);
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "posted" });
  });

  it("stands on the day it went out when it went out on another day", async () => {
    const id = await published();
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
    await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: "not_sent" });
    pass(3 * time.ONE_DAY);
    await sendAgain(id, "x");
    await runJobs();
    await networksAnswer();

    const leftAt = adaptlyPost.posts.live[0]?.publishedAt;
    await expect(listed(id)).resolves.toMatchObject({ scheduledAt: leftAt });
    await expect(read(id)).resolves.toMatchObject({ scheduledAt: leftAt });
  });

  it.each(["POST social-posts", "POST publish"] as const)(
    "says what AdaptlyPost refuses at %s, and sends its words again once they are changed",
    async (operation) => {
      const { id } = await draft({ x: WORDS.x });
      adaptlyPost.answerNext(operation, async () =>
        Response.json(
          {
            code: "post_validation_failed",
            issues: [
              { code: "LINKS", message: "Links are broken apart.", severity: "WARNING" },
              { code: "TEXT_TOO_LONG", message: "The text is too long.", severity: "ERROR" },
            ],
            message: ["Validation failed"],
          },
          { status: httpStatus.BAD_REQUEST },
        ),
      );
      await publish(id);
      await runUntilTaken();

      await expect(versionOf(id, "x")).resolves.toMatchObject({
        failure: "refused",
        failureDetail: "The text is too long.",
        state: "not_sent",
      });
      expect(mockReportError).not.toHaveBeenCalled();
      await call("PATCH", `/${id}/versions/x`, { text: "Shorter." });
      await sendAgain(id, "x");
      await runUntilTaken();
      await networksAnswer();
      expect(liveTexts()).toEqual(["Shorter."]);
      expect(asked("DELETE", /social-posts/)).toEqual([]);
    },
  );

  it.each(["POST social-posts", "POST publish"] as const)(
    "reports a refusal of the key at %s, and can be sent again",
    async (operation) => {
      const { id } = await draft({ x: WORDS.x });
      adaptlyPost.refuseNext(operation, httpStatus.FORBIDDEN, "permission_denied");
      await publish(id);
      await runUntilTaken();

      await expect(versionOf(id, "x")).resolves.toMatchObject({
        failure: "unavailable",
        failureDetail: null,
        state: "not_sent",
      });
      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: httpStatus.FORBIDDEN }),
        { extra: { versionId: expect.any(String) } },
      );
      await sendAgain(id, "x");
      await runUntilTaken();
      await networksAnswer();
      expect(liveTexts()).toEqual([WORDS.x]);
    },
  );

  it("doesn't wait for a person who has to approve it at AdaptlyPost", async () => {
    adaptlyPost.posts.needsApproval = true;
    const id = await published();

    await expect(versionOf(id, "x")).resolves.toMatchObject({
      failure: "unavailable",
      state: "not_sent",
    });
    expect(mockReportMessage).toHaveBeenCalledWith(
      "AdaptlyPost wants a person to approve Huglead's posts",
      "error",
    );
  });

  it("is sent once when two people press Try again", async () => {
    const id = await published();
    await networksAnswer({ LINKEDIN: "No." });
    const answers = await Promise.all([sendAgain(id), sendAgain(id)]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
    ]);
    await runJobs();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
  });

  it("isn't sent again when its words don't fit, its account is gone or the switch is off", async () => {
    const { organizationId } = organization;
    const id = await published();
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
    await call("PATCH", `/${id}/versions/x`, { text: "a".repeat(281) });
    expect(await refusalOf(await sendAgain(id, "x"))).toEqual(refused(errors.CONTENT_NOT_READY));

    await disconnect("linkedin");
    expect(await refusalOf(await sendAgain(id))).toEqual(refused(errors.CONTENT_ACCOUNT_REQUIRED));
    await prisma.contentSettings.create({ data: { isOn: false, organizationId } });
    expect(await refusalOf(await sendAgain(id, "x"))).toEqual(refused(errors.CONTENT_OFF));
    expect(sentJobs).toEqual([]);
  });

  it.each<[string, (old: FakePost) => void, string]>([
    [
      "went out after all",
      (old) => {
        old.status = "PENDING";
        adaptlyPost.finishPosts();
      },
      "posted",
    ],
    ["is being published", (old) => void (old.status = "PENDING"), "sending"],
  ])("sends nothing new when the old post %s", async (_name, happen, state) => {
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runJobs();
    await networksAnswer({ TWITTER: "No." });
    const [old] = atAdaptlyPost();

    if (old === undefined) {
      throw new Error("Nothing was sent");
    }

    happen(old);
    await sendAgain(id, "x");
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: state });
    await networksAnswer();

    expect(asked("POST", /social-posts$/)).toHaveLength(1);
    expect(liveTexts()).toEqual([WORDS.x]);
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });
});

describe("the account a version goes to (integration)", () => {
  it("is marked for a new login when it is signed out, and takes the post after that", async () => {
    adaptlyPost.signOut(accounts.linkedin.id);
    const id = await published();
    await networksAnswer();

    await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: "posted" });
    await expect(versionOf(id, "linkedin")).resolves.toMatchObject({
      failure: "signed_out",
      failureDetail: null,
    });
    const stored = async () =>
      prisma.contentAccount.findUniqueOrThrow({
        where: { adaptlyAccountId: accounts.linkedin.id },
      });
    await expect(stored()).resolves.toMatchObject({ status: "signed_out" });
    const { length } = adaptlyPost.requests;
    await sendAgain(id);
    await runJobs();
    await expect(versionOf(id, "linkedin")).resolves.toMatchObject({ failure: "signed_out" });
    expect(adaptlyPost.requests).toHaveLength(length);

    accounts.linkedin.status = "active";
    await prisma.contentAccount.update({
      where: { id: (await stored()).id },
      data: { status: "active" },
    });
    await sendAgain(id);
    await runJobs();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x, WORDS.linkedin]);
  });

  it("is signed out when it is lost between the draft and publishing it", async () => {
    const { id } = await draft({ x: WORDS.x });
    adaptlyPost.answerNext("POST publish", async (next) => {
      adaptlyPost.signOut(accounts.x.id);
      await next();
      return undefined;
    });
    await publish(id);
    await runJobs();

    await expect(versionOf(id, "x")).resolves.toMatchObject({ failure: "signed_out" });
  });

  it("needs a new login when it was disconnected before its network refused", async () => {
    const id = await published();
    await disconnect("x");
    await networksAnswer({ TWITTER: "No." });

    await expect(versionOf(id, "x")).resolves.toMatchObject({ failure: "signed_out" });
  });

  it("still names the refusal when the accounts can't be checked", async () => {
    const id = await published();
    adaptlyPost.refuseNext("GET social-accounts");
    adaptlyPost.refuseNext("GET social-accounts");
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });

    await expect(versionOf(id, "x")).resolves.toMatchObject({
      failure: "refused",
      failureDetail: "No.",
    });
    expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
      extra: { accountId: expect.any(String), phase: "content_account_check" },
    });
  });

  it("leaves its version out when it is disconnected, and the draft stays when both are", async () => {
    const { id } = await draft();
    await publish(id);
    await disconnect("linkedin");
    await runJobs();
    await networksAnswer();
    await expect(states(id)).resolves.toEqual({ x: "posted" });

    const { id: other } = await draft();
    await publish(other);
    await disconnect("x");
    sentJobs.push(...sentJobs);
    await runJobs();
    await expect(read(other)).resolves.toMatchObject({
      status: "draft",
      versions: [
        { state: "ready", text: WORDS.linkedin },
        { state: "ready", text: WORDS.x },
      ],
    });
    expect(liveTexts()).toEqual([WORDS.x]);
  });

  it("goes back to the drafts by the cron job when the worker stopped after leaving it out", async () => {
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    pass(time.TWO_MINUTES + 1);
    await checkUnconfirmedPosts();
    await disconnect("x");
    vi.spyOn(repositories.contentPost, "returnUnsentToDrafts").mockRejectedValueOnce(STOPPED);
    await run(await runJobs());
    await expect(read(id)).resolves.toMatchObject({ status: "out", versions: [] });

    pass(time.TWO_MINUTES + 1);
    await runCron();
    await expect(listed(id)).resolves.toMatchObject({ status: "draft" });
    expect(adaptlyPost.requests).toEqual([]);
  });

  it.each<[string, boolean, FakeOperation]>([
    ["its first draft is made", false, "POST social-posts"],
    ["the refused post is read", true, "GET social-posts"],
    ["its next draft is made", true, "POST social-posts"],
  ])("gets nothing when it is disconnected while %s", async (_name, isSentAgain, operation) => {
    const id = await sentWhile(isSentAgain, operation, async () => disconnect("x"));

    await expect(listed(id)).resolves.toMatchObject({ status: "draft" });
    await expect(prisma.contentVersion.findFirst({ where: { postId: id } })).resolves.toMatchObject(
      { isIncluded: false, state: "idle", text: WORDS.x },
    );
    expect(asked("POST", /publish$/)).toHaveLength(isSentAgain ? 1 : 0);
    expect(liveTexts()).toEqual([]);
  });

  it.each<[string, boolean, FakeOperation]>([
    ["its first draft is made", false, "POST social-posts"],
    ["the refused post is read", true, "GET social-posts"],
    ["its next draft is made", true, "POST social-posts"],
  ])("is the one connected in its place while %s", async (_name, isSentAgain, operation) => {
    let second: FakeAdaptlyAccount | undefined;
    const id = await sentWhile(isSentAgain, operation, async () => {
      await disconnect("x");
      second = await connectAtFake(adaptlyPost, organization, "x");
    });

    await expect(states(id)).resolves.toEqual({ x: "posted" });
    expect(adaptlyPost.posts.live).toEqual([
      expect.objectContaining({ accountId: second?.id, text: WORDS.x }),
    ]);
    expect(asked("DELETE", /social-posts/)).toEqual([]);
    expect(asked("POST", /publish$/)).toHaveLength(isSentAgain ? 2 : 1);
  });

  it("is never another one than the draft was made for", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runJobs();
    const first = structuredClone(atAdaptlyPost());
    await disconnect("x");
    const second = await connectAtFake(adaptlyPost, organization, "x");
    pass(time.TWO_MINUTES + 1);
    await runCron();
    await networksAnswer();

    expect(adaptlyPost.posts.live).toEqual([expect.objectContaining({ accountId: second.id })]);
    expect(atAdaptlyPost().filter(({ status }) => status === "DRAFT")).toEqual(first);
  });

  it("is never one of another organization", async () => {
    const other = await seedPaidOrganization();
    const { id } = await draft();
    await publish(id);
    await disconnect("linkedin");
    await prisma.contentAccount.updateMany({
      where: { adaptlyAccountId: accounts.x.id },
      data: { organizationId: other.organizationId, userId: other.member.id },
    });
    await connectAtFake(adaptlyPost, other, "linkedin");
    await runJobs();
    pass(time.TWO_MINUTES + 1);
    await runCron();

    expect(asked("POST", /social-posts/)).toEqual([]);
    await expect(read(id)).resolves.toMatchObject({ status: "draft" });
  });
});

describe("a post that didn't go out (integration)", () => {
  const discard = async (id: string) => call("DELETE", `/${id}`);

  it("is discarded, comes back as it was, and can then be sent again", async () => {
    const id = await published();
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
    const before = await read(id);
    await dataOf(await discard(id));

    await expect(listed(id)).resolves.toBeUndefined();
    expect(await refusalOf(await sendAgain(id))).toEqual([httpStatus.NOT_FOUND, errors.NOT_FOUND]);
    await dataOf(await call("POST", `/${id}/restore`));
    await expect(read(id)).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);

    await sendAgain(id);
    await runJobs();
    await networksAnswer();
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "not_sent" });
  });

  it.each(["posted", "sending", "unsure"] as const)(
    "isn't discarded while one of its versions is %s",
    async (state) => {
      const id = await published();
      await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
      await prisma.contentVersion.updateMany({
        where: { network: "x", postId: id },
        data: { state },
      });

      expect(await refusalOf(await discard(id))).toEqual(refused(errors.CONTENT_ALREADY_OUT));
      await expect(states(id)).resolves.toEqual({ linkedin: "not_sent", x: state });
    },
  );

  it("is either discarded or sent when both are pressed at the same moment", async () => {
    const id = await published();
    await networksAnswer({ LINKEDIN: "No.", TWITTER: "No." });
    const sending = repositories.contentVersion.sendAgain.bind(repositories.contentVersion);
    vi.spyOn(repositories.contentVersion, "sendAgain").mockImplementationOnce(
      async (...pressed) => {
        await dataOf(await discard(id));
        return sending(...pressed);
      },
    );

    expect(await refusalOf(await sendAgain(id))).toEqual([httpStatus.NOT_FOUND, errors.NOT_FOUND]);
    expect(sentJobs).toEqual([]);

    await dataOf(await call("POST", `/${id}/restore`));
    const discarding = repositories.contentPost.discard.bind(repositories.contentPost);
    vi.spyOn(repositories.contentPost, "discard").mockImplementationOnce(async (...pressed) => {
      await dataOf(await sendAgain(id));
      return discarding(...pressed);
    });

    expect(await refusalOf(await discard(id))).toEqual(refused(errors.CONTENT_ALREADY_OUT));
    await runJobs();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.linkedin]);
  });

  it("isn't sent when it is discarded at the moment of the press", async () => {
    const { id } = await draft();
    const starting = repositories.contentVersion.startSending.bind(repositories.contentVersion);
    vi.spyOn(repositories.contentVersion, "startSending").mockImplementationOnce(
      async (...pressed) => {
        await dataOf(await discard(id));
        return starting(...pressed);
      },
    );

    expect(await refusalOf(await publish(id))).toEqual(refused(errors.CONTENT_NOT_READY));
    expect(sentJobs).toEqual([]);
    await dataOf(await call("POST", `/${id}/restore`));
    await expect(states(id)).resolves.toEqual({ linkedin: "ready", x: "ready" });
  });
});

describe("what is left at AdaptlyPost (integration)", () => {
  const rowsOf = async (...ids: string[]) =>
    prisma.contentPost.count({ where: { id: { in: ids } } });
  const cleanUp = async () => {
    pass(time.ONE_DAY + 1);
    await deleteDiscardedPosts();
  };

  async function unsent(): Promise<[id: string, atAdaptlyPost: FakePost]> {
    const { id } = await draft({ x: WORDS.x });
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await publish(id);
    await runUntilTaken();
    const left = atAdaptlyPost().at(-1);

    if (left?.status !== "DRAFT") {
      throw new Error("No draft was left behind");
    }

    mockReportError.mockClear();
    return [id, left];
  }

  it("goes with a discarded post, and what couldn't be deleted is tried again alone", async () => {
    const [first] = await unsent();
    const [second] = await unsent();
    const [failing] = await prisma.contentVersion.findMany({
      orderBy: { id: "asc" },
      where: { postId: { in: [first, second] } },
    });
    await call("DELETE", `/${first}`);
    await call("DELETE", `/${second}`);
    adaptlyPost.answerNext("DELETE social-posts", async (next, { url }) => {
      if (!url.endsWith(failing?.adaptlyPostId ?? "")) {
        adaptlyPost.refuseNext("DELETE social-posts");
        await next();
        return undefined;
      }

      return new Response(null, { status: httpStatus.BAD_GATEWAY });
    });

    await cleanUp();
    expect(atAdaptlyPost().map(({ id }) => id)).toEqual([failing?.adaptlyPostId]);
    await expect(rowsOf(first, second)).resolves.toBe(1);
    await expect(rowsOf(failing?.postId ?? "")).resolves.toBe(1);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "content_draft_delete", versionId: failing?.id },
    });

    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([]);
    await expect(rowsOf(first, second)).resolves.toBe(0);
  });

  it("goes with a discarded post when nothing says where it is", async () => {
    const [id, first] = await unsent();
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await dataOf(await call("DELETE", `/${id}`));
    adaptlyPost.posts.forgottenAccounts.add(first.accountId);

    for (const post of atAdaptlyPost()) {
      post.status = "COMPLETED";
    }

    await cleanUp();
    expect(atAdaptlyPost()).toEqual([]);
    await expect(rowsOf(id)).resolves.toBe(0);
  });

  it("stays when it was published or is on its way, and the post goes once that is known", async () => {
    const [id, left] = await unsent();
    await call("DELETE", `/${id}`);
    left.status = "PENDING";
    await cleanUp();
    expect(atAdaptlyPost()).toEqual([left]);
    await expect(rowsOf(id)).resolves.toBe(1);

    adaptlyPost.finishPosts();
    await deleteDiscardedPosts();
    await expect(rowsOf(id)).resolves.toBe(0);
    expect(atAdaptlyPost()).toEqual([expect.objectContaining({ status: "COMPLETED" })]);
  });

  it("is still there after an Undo, which sends the words as they are now", async () => {
    const [id, left] = await unsent();
    left.text = "Written by hand.";
    await call("PATCH", `/${id}/versions/x`, { text: "Said differently." });
    await call("DELETE", `/${id}`);
    pass(time.ONE_HOUR);
    await deleteDiscardedPosts();

    await dataOf(await call("POST", `/${id}/restore`));
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();
    expect(liveTexts()).toEqual(["Said differently."]);
    await cleanUp();
    expect(atAdaptlyPost()).toContainEqual({ ...left, text: "Written by hand." });
  });

  it("can't be brought back with its post anymore, long before it is deleted", async () => {
    const [id, left] = await unsent();
    await call("DELETE", `/${id}`);
    pass(13 * time.ONE_HOUR);

    expect((await call("POST", `/${id}/restore`)).status).toBe(httpStatus.NOT_FOUND);
    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([left]);
    pass(11 * time.ONE_HOUR + 1);
    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([]);
  });

  it("is still the draft of a version that was left out of a post that went out", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    const { id } = await draft();
    await publish(id);
    const waiting = await runJobs();
    const held = await prisma.contentVersion.findFirstOrThrow({
      where: { postId: id, publishAskedAt: null },
    });
    await disconnect(held.network);
    await run(waiting);
    await networksAnswer();
    const left = structuredClone(atAdaptlyPost());
    expect(left.map(({ status }) => status).toSorted()).toEqual(["COMPLETED", "DRAFT"]);

    await cleanUp();
    expect(atAdaptlyPost()).toEqual(left);
    await expect(rowsOf(id)).resolves.toBe(1);
  });

  it("is nothing when the post is deleted while its draft is made", async () => {
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    adaptlyPost.answerNext("POST social-posts", async (next) => {
      await next();
      await prisma.contentPost.delete({ where: { id } });
      return undefined;
    });
    await runUntilTaken();

    expect(atAdaptlyPost()).toEqual([]);
    expect(asked("POST", /publish$/)).toEqual([]);
  });

  it("goes with a discarded post after every try, also the ones of earlier tries", async () => {
    const [id, first] = await unsent();
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    expect(atAdaptlyPost()).toHaveLength(2);
    await dataOf(await call("DELETE", `/${id}`));

    first.status = "PENDING";
    await cleanUp();
    expect(atAdaptlyPost()).toEqual([first]);
    await expect(rowsOf(id)).resolves.toBe(1);

    first.status = "FAILED";
    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([]);
    await expect(rowsOf(id)).resolves.toBe(0);
  });

  it("goes with its organization, also one of an earlier try that nothing says anything about", async () => {
    const { organizationId } = organization;
    vi.spyOn(storageService, "deletePublicFolder").mockResolvedValue();
    const [id, first] = await unsent();
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await prisma.organization.update({
      where: { id: organizationId },
      data: { deletedAt: new Date() },
    });

    first.status = "PENDING";
    await deleteContentOf(organizationId);
    expect(atAdaptlyPost()).toEqual([first]);
    await expect(rowsOf(id)).resolves.toBe(1);

    first.status = "FAILED";
    adaptlyPost.posts.forgottenAccounts.add(first.accountId);
    await deleteContentOf(organizationId);
    expect(atAdaptlyPost()).toEqual([]);
    await expect(rowsOf(id)).resolves.toBe(0);
  });

  it("stays when a person published the one of an earlier try, and the discarded post goes", async () => {
    const [id, first] = await unsent();
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await dataOf(await call("DELETE", `/${id}`));
    first.status = "PENDING";
    adaptlyPost.finishPosts();
    await cleanUp();

    expect(atAdaptlyPost()).toEqual([first]);
    await expect(rowsOf(id)).resolves.toBe(0);
  });

  it("is kept when only the answer to storing it was lost, and goes out once", async () => {
    const { contentVersion } = repositories;
    const { changeSending } = contentVersion;
    vi.spyOn(contentVersion, "changeSending").mockImplementationOnce(async (...change) => {
      await changeSending.apply(contentVersion, change);
      throw new Error("The database didn't answer");
    });
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runUntilTaken();
    await networksAnswer();

    expect(asked("DELETE", /social-posts/)).toEqual([]);
    expect(asked("POST", /social-posts$/)).toHaveLength(1);
    expect(liveTexts()).toEqual([WORDS.x]);
  });

  it("goes with its organization, whose posts stay until nothing is on its way", async () => {
    const { organizationId } = organization;
    vi.spyOn(storageService, "deletePublicFolder").mockResolvedValue();
    await prisma.contentSettings.create({ data: { organizationId } });
    const settingsLeft = async () => prisma.contentSettings.count({ where: { organizationId } });
    const posted = await published();
    await networksAnswer();
    const [failed, left] = await unsent();
    const { id: leaving } = await draft({ x: "On its way." });
    await publish(leaving);
    await runUntilTaken();
    const deletedAt = new Date(Date.now() - time.ONE_DAY);
    await prisma.organization.update({ where: { id: organizationId }, data: { deletedAt } });

    await deleteContentOf(organizationId);
    pass(time.FIVE_MINUTES + 1);
    await deleteContentOf(organizationId);
    expect(adaptlyPost.posts.stored.has(left.id)).toBe(false);
    await expect(rowsOf(posted, failed)).resolves.toBe(0);
    await expect(rowsOf(leaving)).resolves.toBe(1);
    await expect(settingsLeft()).resolves.toBe(1);

    adaptlyPost.finishPosts();
    await deleteContentOf(organizationId);
    await expect(rowsOf(leaving)).resolves.toBe(0);
    await expect(settingsLeft()).resolves.toBe(0);
    expect(atAdaptlyPost().map(({ status }) => status)).toEqual(Array(3).fill("COMPLETED"));
  });

  it("goes a day after its organization, when its account is gone and nothing says where it is", async () => {
    const { organizationId } = organization;
    vi.spyOn(storageService, "deletePublicFolder").mockResolvedValue();
    await prisma.contentSettings.create({ data: { organizationId } });
    const { id: lost } = await draft({ x: WORDS.x });
    await publish(lost);
    await runUntilTaken();
    const { id: leaving } = await draft({ linkedin: "On its way." });
    await publish(leaving);
    await runUntilTaken();
    await prisma.organization.update({
      where: { id: organizationId },
      data: { deletedAt: new Date() },
    });
    const [post] = atAdaptlyPost();
    adaptlyPost.posts.forgottenAccounts.add(post?.accountId ?? "");

    pass(time.ONE_HOUR);
    await deleteContentOf(organizationId);
    await expect(rowsOf(lost, leaving)).resolves.toBe(2);

    pass(time.ONE_DAY);
    await deleteContentOf(organizationId);
    await expect(rowsOf(lost)).resolves.toBe(0);
    await expect(rowsOf(leaving)).resolves.toBe(1);
    expect(atAdaptlyPost()).toEqual([expect.objectContaining({ text: "On its way." })]);
  });
});

describe("a draft at AdaptlyPost that a person wrote in (integration)", () => {
  const OWN_WORDS = "My own words.";
  const drafts = () => atAdaptlyPost().filter(({ status }) => status === "DRAFT");

  function onlyDraft(): FakePost {
    const [only, ...more] = drafts();

    if (only === undefined) {
      throw new Error("No draft was left behind");
    }

    expect(more).toEqual([]);
    return only;
  }

  async function lostDraft(): Promise<FakePost> {
    adaptlyPost.loseNextAnswer("POST social-posts");
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runUntilTaken();
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x]);
    return onlyDraft();
  }

  function writeJustBefore(operation: FakeOperation, find: () => FakePost): void {
    adaptlyPost.answerNext(operation, async (next) => {
      find().text = OWN_WORDS;
      await next();
      return undefined;
    });
  }

  it("stays when it was lost: no request to delete it arrives, before which they could still write", async () => {
    const lost = await lostDraft();
    writeJustBefore("DELETE social-posts", () => lost);
    pass(time.ONE_DAY);
    await deleteDiscardedPosts();

    expect(adaptlyPost.posts.stored.get(lost.id)).toBe(lost);
    expect(asked("DELETE", /social-posts/)).toEqual([]);
  });

  it("stays next to a lost one, which nothing deletes either", async () => {
    const lost = await lostDraft();
    const mine = adaptlyPost.posts.store({
      accountId: accounts.x.id,
      platform: "TWITTER",
      text: WORDS.x,
    });
    const left = structuredClone([lost, mine]);
    pass(time.ONE_DAY);
    await deleteDiscardedPosts();

    expect(drafts()).toEqual(left);
  });

  it("stays when its post didn't go out, and Try again sends a new one", async () => {
    const { id } = await draft({ x: WORDS.x });
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await publish(id);
    await runUntilTaken();
    const fixed = onlyDraft();
    writeJustBefore("DELETE social-posts", () => fixed);
    fixed.text = OWN_WORDS;
    pass(time.ONE_DAY);
    await deleteDiscardedPosts();
    expect(drafts()).toEqual([fixed]);

    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x]);
    pass(time.ONE_DAY);
    await deleteDiscardedPosts();
    expect(drafts()).toEqual([expect.objectContaining({ id: fixed.id, text: OWN_WORDS })]);
  });

  async function failedOnce(): Promise<[id: string, first: FakePost]> {
    const { id } = await draft({ x: WORDS.x });
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await publish(id);
    await runUntilTaken();
    const first = onlyDraft();
    first.text = OWN_WORDS;

    return [id, first];
  }

  async function failedTwice(): Promise<[id: string, first: FakePost]> {
    const [id, first] = await failedOnce();
    adaptlyPost.refuseNext("POST publish", httpStatus.FORBIDDEN);
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();

    return [id, first];
  }

  it("is the post when they published it before Try again, also one of an earlier try", async () => {
    const [id, first] = await failedTwice();
    first.status = "PENDING";
    adaptlyPost.finishPosts();
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();

    expect(liveTexts()).toEqual([OWN_WORDS]);
    await expect(versionOf(id, "x")).resolves.toMatchObject({
      postUrl: first.postUrl,
      state: "posted",
    });
  });

  it("is the post as soon as they publish one of an earlier try, without Try again", async () => {
    const [id, first] = await failedTwice();
    const second = drafts().find((left) => left.id !== first.id);
    first.status = "PENDING";
    await networksAnswer();

    expect(liveTexts()).toEqual([OWN_WORDS]);
    expect(drafts()).toEqual([second]);
    await expect(versionOf(id, "x")).resolves.toMatchObject({
      failure: null,
      postUrl: first.postUrl,
      state: "posted",
    });
    await expect(prisma.contentOldPost.count({ where: { id: second?.id } })).resolves.toBe(1);
  });

  it.each<[string, () => Promise<void> | void]>([
    ["nothing tells yet", () => undefined],
    ["its event gets lost", () => void adaptlyPost.finishPosts()],
    ["its event comes first", async () => networksAnswer()],
  ])(
    "is the only post when they publish one of an earlier try between two attempts, and %s",
    async (_, happen) => {
      const [id, first] = await failedTwice();
      adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
      await dataOf(await sendAgain(id, "x"));
      const again = await runJobs();
      const left = drafts().filter((post) => post !== first);
      first.status = "PENDING";
      await happen();
      await run(again);
      await networksAnswer();

      expect(liveTexts()).toEqual([OWN_WORDS]);
      expect(drafts()).toEqual(left);
      await expect(states(id)).resolves.toEqual({ x: "posted" });
      const old = await prisma.contentOldPost.findMany({ where: { version: { postId: id } } });
      expect(old.map(({ id: oldId }) => oldId)).toEqual(
        expect.arrayContaining(left.map(({ id: leftId }) => leftId)),
      );
    },
  );

  it("is found out also when AdaptlyPost can't be reached at first, days later", async () => {
    const [id, first] = await failedTwice();
    pass(time.ONE_WEEK);
    first.status = "PENDING";

    for (const event of adaptlyPost.finishPosts()) {
      await deliverAdaptlyPostEvent(app, event);
    }

    adaptlyPost.refuseNext("GET social-posts");
    const again = await runJobs();
    await expect(states(id)).resolves.toEqual({ x: "not_sent" });
    await run(again);

    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it.each([
    ["the last try", failedOnce],
    ["an earlier try", failedTwice],
  ])("stays with them when they moved the one of %s to another network", async (_, fail) => {
    const [id, first] = await fail();
    Object.assign(first, { platform: "LINKEDIN", status: "PENDING" });
    await dataOf(await call("DELETE", `/${id}`));
    pass(time.ONE_DAY + 1);
    await deleteDiscardedPosts();

    expect(atAdaptlyPost()).toEqual([first]);
    await expect(prisma.contentPost.count({ where: { id } })).resolves.toBe(0);
  });

  it.each([
    ["the last try", failedOnce],
    ["an earlier try", failedTwice],
  ])("goes with its organization, also when they moved the one of %s", async (_, fail) => {
    const [, first] = await fail();
    Object.assign(first, { platform: "LINKEDIN", status: "PENDING" });
    await prisma.organization.update({
      where: { id: organization.organizationId },
      data: { deletedAt: new Date() },
    });
    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([first]);

    adaptlyPost.finishPosts();
    await deleteDiscardedPosts();
    expect(atAdaptlyPost()).toEqual([]);
  });

  it("isn't published when they moved it to another network before the next ask", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS, "rate_limited", {
      "Retry-After": "90",
    });
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    const again = await runJobs();
    const moved = onlyDraft();
    Object.assign(moved, { platform: "LINKEDIN", status: "PENDING", text: OWN_WORDS });
    await run(again);
    await networksAnswer();

    expect(asked("POST", /publish$/).map(({ url }) => url.includes(moved.id))).toEqual([
      true,
      false,
    ]);
    expect(adaptlyPost.posts.stored.get(moved.id)).toMatchObject({ text: OWN_WORDS });
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it("is waited for when Try again finds one of an earlier try on its way", async () => {
    const [id, first] = await failedTwice();
    first.status = "PENDING";
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "sending" });

    await networksAnswer();
    expect(liveTexts()).toEqual([OWN_WORDS]);
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it.each([
    ["the last try", failedOnce],
    ["an earlier try", failedTwice],
  ])("isn't waited for when they published the one of %s on another network", async (_, fail) => {
    const [id, first] = await fail();
    Object.assign(first, { platform: "LINKEDIN", status: "COMPLETED" });
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x]);
    expect(adaptlyPost.posts.stored.get(first.id)).toMatchObject({ text: OWN_WORDS });
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it.each([
    ["the last try", failedOnce],
    ["an earlier try", failedTwice],
  ])("never goes out twice when nothing says where the one of %s is", async (_, fail) => {
    const [id, first] = await fail();
    first.status = "PENDING";
    adaptlyPost.finishPosts();
    await disconnect("x");
    adaptlyPost.posts.forgottenAccounts.add(first.accountId);
    pass(time.ONE_MINUTE);
    await connectAtFake(adaptlyPost, organization, "x");
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();

    expect(liveTexts()).toEqual([OWN_WORDS]);
    await expect(states(id)).resolves.toEqual({ x: "sending" });
  });

  it("can be sent again once they turned it back into a draft, also after a day", async () => {
    const [id, first] = await failedOnce();
    first.status = "PENDING";
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    pass(time.ONE_DAY + 1);
    await runCron();
    await checkUnsurePosts();
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "unsure" });

    first.status = "DRAFT";
    await checkUnsurePosts();
    await runUntilTaken();
    await expect(versionOf(id, "x")).resolves.toMatchObject({
      failure: "unavailable",
      state: "not_sent",
    });

    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await networksAnswer();
    expect(liveTexts()).toEqual([WORDS.x]);
    expect(drafts()).toEqual([expect.objectContaining({ id: first.id, text: OWN_WORDS })]);
  });

  it("stays when it was waited for and they turned it back into a draft", async () => {
    const [id, first] = await failedTwice();
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    await dataOf(await sendAgain(id, "x"));
    const again = await runJobs();
    adaptlyPost.posts.stored.clear();
    adaptlyPost.posts.stored.set(first.id, first);
    first.status = "PENDING";
    await run(again);
    first.status = "DRAFT";
    pass(ASKED_AGAIN_AFTER_MS);
    await runCron();
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x]);
    expect(drafts()).toEqual([expect.objectContaining({ id: first.id, text: OWN_WORDS })]);
  });

  async function waitedFor(): Promise<[id: string, first: FakePost]> {
    const [id, first] = await failedOnce();
    first.status = "PENDING";
    await dataOf(await sendAgain(id, "x"));
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "sending" });

    return [id, first];
  }

  it("is no longer waited for once they moved it to another network", async () => {
    const [id, first] = await waitedFor();
    first.platform = "LINKEDIN";
    pass(time.FIVE_MINUTES + 1);
    await runCron();
    await networksAnswer();

    expect(adaptlyPost.posts.live.map(({ platform, text }) => [platform, text]).toSorted()).toEqual(
      [
        ["LINKEDIN", OWN_WORDS],
        ["TWITTER", WORDS.x],
      ],
    );
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it("is made again when they moved it to another network just before it is published", async () => {
    adaptlyPost.answerNext("POST publish", async (next) => {
      Object.assign(onlyDraft(), { platform: "LINKEDIN", status: "PENDING", text: OWN_WORDS });
      await next();
      return undefined;
    });
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "sending" });
    pass(time.FIVE_MINUTES + 1);
    await runCron();
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x, OWN_WORDS]);
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it("can be sent again once they moved it to another network after a day", async () => {
    const [id, first] = await waitedFor();
    pass(time.ONE_DAY + 1);
    await runCron();
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "unsure" });

    first.platform = "LINKEDIN";
    await checkUnsurePosts();
    await runUntilTaken();
    await expect(states(id)).resolves.toEqual({ x: "not_sent" });
  });

  it("is still waited for when the account it may have gone out from was replaced", async () => {
    const [id, first] = await waitedFor();
    await disconnect("x");
    pass(time.FIVE_MINUTES + 1);
    await connectAtFake(adaptlyPost, organization, "x");
    first.platform = "LINKEDIN";
    await runCron();
    await runUntilTaken();

    expect(atAdaptlyPost()).toEqual([first]);
    await expect(states(id)).resolves.toEqual({ x: "sending" });
  });

  it("is made again when they deleted it before it is published again", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    const again = await runJobs();
    adaptlyPost.posts.stored.clear();
    await run(again);
    await networksAnswer();

    expect(liveTexts()).toEqual([WORDS.x]);
    await expect(states(id)).resolves.toEqual({ x: "posted" });
  });

  it.each<[string, () => void]>([
    ["before it is published", () => writeJustBefore("POST publish", onlyDraft)],
    [
      "before it is published again",
      () => {
        adaptlyPost.answerNext("POST publish", async () => {
          onlyDraft().text = OWN_WORDS;
          return new Response(null, { status: httpStatus.TOO_MANY_REQUESTS });
        });
      },
    ],
    [
      "as soon as it is made",
      () =>
        adaptlyPost.answerNext("POST social-posts", async (next) => {
          await next();
          onlyDraft().text = OWN_WORDS;
          return undefined;
        }),
    ],
  ])("goes out as they left it when they write in it %s", async (_name, write) => {
    write();
    await published({ x: WORDS.x });
    await networksAnswer();

    expect(liveTexts()).toEqual([OWN_WORDS]);
    expect(atAdaptlyPost()).toHaveLength(1);
  });
});

describe("a post that is out (integration)", () => {
  it("can't be changed, written, sent or discarded", async () => {
    const id = await published();
    const attempts = async () => [
      await refusalOf(await call("PATCH", `/${id}/versions/linkedin`, { text: "New" })),
      await refusalOf(await call("PATCH", `/${id}`, { hasStoryLink: false })),
      await refusalOf(await sendAgain(id)),
      await refusalOf(await publish(id)),
      await refusalOf(await call("DELETE", `/${id}`)),
    ];
    const allRefused = Array.from({ length: 5 }, () => refused(errors.CONTENT_ALREADY_OUT));
    await expect(attempts()).resolves.toEqual(allRefused);
    await networksAnswer();
    const before = await read(id);
    await expect(attempts()).resolves.toEqual(allRefused);
    await dataOf(await call("POST", `/${id}/versions/linkedin/write`));

    await expect(read(id)).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);
  });

  it("belongs to its own organization", async () => {
    const { id: storyId } = await seedStory(organization.organizationId);
    const id = await published();
    await networksAnswer({ LINKEDIN: "No." });
    const { id: ready } = await draft(WORDS, { storyId });
    const stored = async () => prisma.contentVersion.findMany({ orderBy: { id: "asc" } });
    const before = await stored();
    organization = await seedPaidOrganization();
    await connectAtFake(adaptlyPost, organization, "linkedin");

    for (const attempt of [
      await publish(ready),
      await sendAgain(id),
      await call("PATCH", `/${id}/versions/linkedin`, { text: "Mine" }),
    ]) {
      expect(await refusalOf(attempt)).toEqual([httpStatus.NOT_FOUND, errors.NOT_FOUND]);
    }

    await expect(stored()).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);
  });

  it("can't be sent again before it was sent", async () => {
    const { id } = await draft();

    expect((await sendAgain(id)).status).toBe(httpStatus.NOT_FOUND);
    expect(sentJobs).toEqual([]);
  });

  it("is only looked at when AdaptlyPost says something about it", async () => {
    const id = await published();
    const events = adaptlyPost.finishPosts({ TWITTER: "No." });
    const [first] = events;

    if (first === undefined) {
      throw new Error("Nothing went out");
    }

    for (const event of [
      ...events,
      ...events,
      adaptlyPost.event("post.partially_failed", { post: { id: atAdaptlyPost()[0]?.id } }),
      adaptlyPost.event("post.published", { post: { id: randomUUID() } }),
      adaptlyPost.event("post.scheduled", { post: { id: atAdaptlyPost()[0]?.id } }),
    ]) {
      expect((await deliverAdaptlyPostEvent(app, event)).status).toBe(httpStatus.OK);
    }

    expect(sentJobs).toHaveLength(5);
    expect(new Set(sentJobs.map(({ type }) => type))).toEqual(new Set(["content.look"]));
    await runJobs();
    await expect(states(id)).resolves.toEqual({ linkedin: "posted", x: "not_sent" });

    const unreadable = adaptlyPost.event("post.failed", { post: {} });
    expect((await deliverAdaptlyPostEvent(app, unreadable)).status).toBe(httpStatus.BAD_REQUEST);
    const forged = { ...first, signature: "sha256=00" };
    expect((await deliverAdaptlyPostEvent(app, forged)).status).toBe(httpStatus.BAD_REQUEST);
    expect(sentJobs).toEqual([]);
  });

  it("doesn't believe a webhook that says more than AdaptlyPost does", async () => {
    const id = await published();
    const [post] = atAdaptlyPost();
    await deliverAdaptlyPostEvent(
      app,
      adaptlyPost.event("post.published", { post: { ...post, status: "COMPLETED" } }),
    );
    await runJobs();

    await expect(states(id)).resolves.toEqual({ linkedin: "sending", x: "sending" });
  });

  it("doesn't believe a webhook about a post that nobody asked to publish yet", async () => {
    adaptlyPost.refuseNext("POST publish", httpStatus.TOO_MANY_REQUESTS);
    const { id } = await draft({ x: WORDS.x });
    await publish(id);
    await runJobs();
    const post = { id: atAdaptlyPost()[0]?.id };
    await deliverAdaptlyPostEvent(app, adaptlyPost.event("post.failed", { post }));
    await runJobs();

    await expect(states(id)).resolves.toEqual({ x: "sending" });
    expect(asked("POST", /publish$/)).toHaveLength(1);
  });

  it("is looked at for nothing when it is gone, posted or never sent", async () => {
    const { id } = await draft();
    const version = await prisma.contentVersion.findFirstOrThrow({ where: { postId: id } });
    await run([
      { type: "content.send", versionId: version.id },
      { type: "content.look", versionId: version.id },
      { type: "content.send", versionId: randomUUID() },
      { type: "content.look", versionId: randomUUID() },
    ]);

    expect(adaptlyPost.requests).toEqual([]);
    await expect(read(id)).resolves.toMatchObject({ status: "draft" });
  });
});
