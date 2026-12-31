import type { ContentNetwork } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { setUpAdaptlyPost } from "../helpers/content-accounts.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { type FakePost, toAnsweredPost } from "../helpers/fake-adaptlypost-posts.js";
import type {
  AdaptlyPostEvent,
  FakeAdaptlyPost,
  FakeOperation,
} from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { prisma } = await import("@huglead/db");
const { adaptlyPostWebhookService, contentPostingService, contentPostService } =
  await import("../../src/services/index.js");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { engineConstants } = await import("../../src/engine/constants.js");
const { checkUnconfirmedPosts } =
  await import("../../src/engine/content-posts/unconfirmed-posts.js");
const { hasDraftMark } = await import("../../src/engine/content-posts/draft-mark.js");
const { deleteLeftoverDrafts, deleteLostDrafts } =
  await import("../../src/engine/content-posts/leftover-drafts.js");
const { connectAtFake, seedPost, seedStory } = await import("../helpers/content-posts.js");

interface QueuedJob {
  attempts: number;
  body: EngineMessage;
}

interface WorldAccount {
  connectedForRequests: number;
  organizationId: string;
}

interface World {
  accounts: Map<string, WorldAccount>;
  byHand: FakePost[];
  done: EngineMessage[];
  edits: number;
  events: AdaptlyPostEvent[];
  hasIgnoredWords: boolean;
  held: Array<() => Promise<void>>;
  posts: Array<{ id: string; organizationId: string }>;
  queue: QueuedJob[];
}

type Step = (world: World, first: number, second: number) => Promise<void>;

const NETWORKS = ["linkedin", "x"] as const satisfies readonly ContentNetwork[];
const OPERATIONS = [
  "POST social-posts",
  "POST publish",
  "GET social-posts",
  "DELETE social-posts",
  "PATCH social-posts",
] as const satisfies readonly FakeOperation[];
const BEFORE_PUBLISHING = [
  "POST social-posts",
  "PATCH social-posts",
  "GET social-posts",
  "DELETE social-posts",
] as const satisfies readonly FakeOperation[];
const WAITS = [
  time.ONE_MINUTE,
  time.TWO_MINUTES + 1,
  time.FIVE_MINUTES + 1,
  time.ONE_HOUR,
  time.ONE_DAY,
];
const { publishArrivesWithinMs } = engineConstants.contentPosting;

let adaptlyPost: FakeAdaptlyPost;
let organizations: OrganizationRoster[];

function at<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];

  if (item === undefined) {
    throw new Error("Nothing to pick from");
  }

  return item;
}

function tagOf(postId: string, network: ContentNetwork): string {
  return `${postId}/${network}`;
}

async function attemptTo(...work: Array<Promise<unknown>>): Promise<void> {
  await Promise.allSettled(work);
}

async function pass(ms: number): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  await adaptlyPost.letLateRequestsArrive();
}

async function runJobs({ done, queue }: World, jobs: readonly QueuedJob[]): Promise<void> {
  const deliveries = jobs.map((job) => ({ id: randomUUID(), job }));
  await consumeEngineBatch(
    batchOf(...deliveries.map(({ id, job }) => delivery(id, job.body, job.attempts))),
  );

  for (const { id, job } of deliveries) {
    done.push(job.body);

    if (outcomes.get(id) !== "acknowledged" && job.attempts < engineConstants.triesPerJob) {
      queue.push({ ...job, attempts: job.attempts + 1 });
    }
  }
}

function takeJob({ queue }: World, index: number): QueuedJob[] {
  return queue.splice(queue.length === 0 ? 0 : index % queue.length, 1);
}

async function hear({ events }: World, index: number): Promise<void> {
  if (events.length > 0) {
    await adaptlyPostWebhookService.take(new TextEncoder().encode(at(events, index).body));
  }
}

async function letGo({ held }: World, index: number): Promise<void> {
  await held.splice(held.length === 0 ? 0 : index % held.length, 1)[0]?.();
}

async function connect(world: World, index: number, network: ContentNetwork): Promise<void> {
  const organization = at(organizations, index);
  const { organizationId } = organization;
  const { id } = await connectAtFake(adaptlyPost, organization, network);
  world.accounts.set(id, { connectedForRequests: Infinity, organizationId });
}

async function disconnect(
  world: World,
  index: number,
  network: ContentNetwork,
): Promise<string | null> {
  const { organizationId } = at(organizations, index);
  const connected = { connectedAt: { not: null }, network, organizationId };
  const old = await prisma.contentAccount.findFirst({ where: connected });
  const adaptlyAccountId = old?.adaptlyAccountId ?? null;

  if (adaptlyAccountId !== null) {
    await prisma.contentAccount.updateMany({
      where: connected,
      data: { connectedAt: null, removedAt: new Date() },
    });
    const connectedForRequests = adaptlyPost.requests.length;
    world.accounts.set(adaptlyAccountId, { connectedForRequests, organizationId });
  }

  return adaptlyAccountId;
}

function discard({ posts }: World, post: number): Promise<void> {
  return contentPostService.discard(at(posts, post));
}

function sendAgain({ posts }: World, post: number, network: number): Promise<void> {
  const { id: postId, organizationId } = at(posts, post);
  return contentPostingService.sendAgain({
    network: at(NETWORKS, network),
    organizationId,
    postId,
  });
}

const STEPS = {
  press: async ({ posts }, post) => attemptTo(contentPostingService.publish(at(posts, post))),
  pressTwice: async ({ posts }, post) =>
    attemptTo(
      contentPostingService.publish(at(posts, post)),
      contentPostingService.publish(at(posts, post)),
    ),
  tryAgain: async (world, post, network) => attemptTo(sendAgain(world, post, network)),
  tryAgainTwice: async (world, post, network) =>
    attemptTo(sendAgain(world, post, network), sendAgain(world, post, network)),
  discard: async (world, post) => attemptTo(discard(world, post)),
  discardAndTryAgain: async (world, post, network) =>
    attemptTo(sendAgain(world, post, network), discard(world, post)),
  restore: async ({ posts }, post) => attemptTo(contentPostService.restore(at(posts, post))),
  edit: async (world, post, index) => {
    const { id: postId, organizationId } = at(world.posts, post);
    const network = at(NETWORKS, index);
    world.edits += 1;
    const text = `${tagOf(postId, network)} edit ${String(world.edits)}`;
    await attemptTo(contentPostService.saveText({ network, organizationId, postId, text }));
  },
  runJob: async (world, index) => runJobs(world, takeJob(world, index)),
  runJobsAtOnce: async (world, first, second) =>
    runJobs(world, [...takeJob(world, first), ...takeJob(world, second)]),
  runJobTwice: async (world, index) => {
    const jobs = takeJob(world, index);
    await runJobs(world, [...jobs, ...jobs]);
  },
  repeatJob: async (world, first, second) => {
    if (world.done.length > 0) {
      const bodies = [at(world.done, first), at(world.done, second)];
      await runJobs(
        world,
        bodies.map((body) => ({ attempts: engineConstants.triesPerJob, body })),
      );
    }
  },
  holdJob: async (world, index, moment) => {
    const { promise: held, resolve: hold } = Promise.withResolvers<undefined>();
    const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
    adaptlyPost.answerNext(at(BEFORE_PUBLISHING, moment), async (next) => {
      hold(undefined);
      await released;
      await next();
      return undefined;
    });
    const ended = runJobs(world, takeJob(world, index)).finally(() => {
      release(undefined);
    });
    world.held.push(async () => {
      release(undefined);
      await ended;
    });
    await Promise.race([held, ended]);
  },
  letGo: async (world, index) => letGo(world, index),
  cron: async () => checkUnconfirmedPosts(),
  cleanUp: async () => {
    await deleteLeftoverDrafts();
    await deleteLostDrafts();
  },
  networksTake: async ({ events }) => void events.push(...adaptlyPost.finishPosts()),
  networksRefuse: async ({ events }) =>
    void events.push(...adaptlyPost.finishPosts({ LINKEDIN: "No.", TWITTER: "No." })),
  linkedinRefuses: async ({ events }) =>
    void events.push(...adaptlyPost.finishPosts({ LINKEDIN: "No." })),
  hear: async (world, index) => hear(world, index),
  hearTwice: async (world, index) => {
    await Promise.all([hear(world, index), hear(world, index)]);
  },
  ignoreWords: async (world) => {
    world.hasIgnoredWords = true;
    adaptlyPost.answerNext("PATCH social-posts", async (_next, { url }) => {
      const marked = adaptlyPost.posts.stored.get(url.split("/").at(-1) ?? "");
      return marked === undefined
        ? new Response(null, { status: httpStatus.NOT_FOUND })
        : Response.json(toAnsweredPost(marked));
    });
  },
  loseAnswer: async (_, operation) => adaptlyPost.loseNextAnswer(at(OPERATIONS, operation)),
  breakDown: async (_, operation) => adaptlyPost.refuseNext(at(OPERATIONS, operation)),
  limitRate: async (_, operation) =>
    adaptlyPost.refuseNext(at(OPERATIONS, operation), httpStatus.TOO_MANY_REQUESTS),
  refuseText: async (_, operation) =>
    adaptlyPost.refuseNext(at(OPERATIONS.slice(0, 2), operation), httpStatus.BAD_REQUEST),
  refuseKey: async (_, operation) =>
    adaptlyPost.refuseNext(at(OPERATIONS, operation), httpStatus.UNAUTHORIZED),
  timeOut: async (_, operation, part) =>
    adaptlyPost.delayNext(at(OPERATIONS, operation), (publishArrivesWithinMs / 5) * part),
  wait: async (_, long) => pass(at(WAITS, long)),
  replaceAccount: async (world, index, wanted) => {
    const network = at(NETWORKS, wanted);
    const adaptlyAccountId = await disconnect(world, index, network);

    if (adaptlyAccountId !== null) {
      await prisma.contentAccount.deleteMany({ where: { adaptlyAccountId } });
      adaptlyPost.accounts.delete(adaptlyAccountId);
    }

    await connect(world, index, network);
  },
  disconnect: async (world, index, network) =>
    void (await disconnect(world, index, at(NETWORKS, network))),
  signOut: async (_, index) => {
    const account = at([...adaptlyPost.accounts.values()], index);
    adaptlyPost.signOut(account.id);
  },
  signIn: async () => {
    for (const account of adaptlyPost.accounts.values()) {
      account.status = "active";
    }

    await prisma.contentAccount.updateMany({ data: { status: "active" } });
  },
} satisfies Record<string, Step>;

const stepName = fc.oneof(
  {
    arbitrary: fc.constantFrom("press", "tryAgain", "runJob", "networksTake", "cron", "wait"),
    weight: 5,
  },
  {
    arbitrary: fc.constantFrom("disconnect", "holdJob", "letGo", "replaceAccount"),
    weight: 3,
  },
  {
    arbitrary: fc.constantFrom(
      "hear",
      "networksRefuse",
      "repeatJob",
      "runJobsAtOnce",
      "runJobTwice",
    ),
    weight: 3,
  },
  {
    arbitrary: fc.constantFrom("breakDown", "ignoreWords", "limitRate", "loseAnswer", "timeOut"),
    weight: 3,
  },
  {
    arbitrary: fc.constantFrom(
      "cleanUp",
      "discard",
      "discardAndTryAgain",
      "edit",
      "hearTwice",
      "linkedinRefuses",
      "pressTwice",
      "refuseKey",
      "refuseText",
      "restore",
      "signIn",
      "signOut",
      "tryAgainTwice",
    ),
    weight: 2,
  },
) satisfies fc.Arbitrary<keyof typeof STEPS>;

function liveCount(tag: string): number {
  return adaptlyPost.posts.live.filter(({ text }) => text.startsWith(tag)).length;
}

async function storedVersions({ posts }: World) {
  const versions = await prisma.contentVersion.findMany({
    where: { postId: { in: posts.map(({ id }) => id) } },
    include: { post: true },
  });

  return versions.map((version) => ({
    ...version,
    live: liveCount(tagOf(version.postId, version.network)),
  }));
}

function publishedPost({ url }: Request): FakePost | undefined {
  const id = /social-posts\/([^/]+)\/publish$/.exec(url)?.[1];
  return id === undefined ? undefined : adaptlyPost.posts.stored.get(id);
}

function expectConnectedAccounts({ accounts, posts }: World): void {
  for (const [index, request] of adaptlyPost.requests.entries()) {
    const published = publishedPost(request);

    if (published !== undefined) {
      const { accountId, text } = published;
      const account = accounts.get(accountId);
      expect(account?.connectedForRequests).toBeGreaterThan(index);
      expect(posts.find(({ id }) => text.startsWith(id))?.organizationId).toBe(
        account?.organizationId,
      );
    }
  }
}

async function expectAtMostOnce(world: World): Promise<void> {
  for (const { live, post, state } of await storedVersions(world)) {
    expect(live).toBeLessThanOrEqual(1);
    expect(post.discardedAt !== null && state === "sending").toBe(false);

    if (state === "posted") {
      expect(live).toBe(1);
    }
  }

  expectConnectedAccounts(world);
  expect(world.byHand.map(({ id }) => adaptlyPost.posts.stored.get(id))).toEqual(world.byHand);
}

async function expectNothingLost({ byHand, hasIgnoredWords }: World): Promise<void> {
  await pass(time.ONE_HOUR + 1);
  await deleteLeftoverDrafts();
  await deleteLostDrafts();
  const drafts = [...adaptlyPost.posts.stored.values()].filter(({ status }) => status === "DRAFT");
  const versions = await prisma.contentVersion.findMany();
  const known = new Set([
    ...byHand.map(({ id }) => id),
    ...versions.map(({ adaptlyPostId }) => adaptlyPostId),
  ]);
  const lost = drafts.filter(({ id }) => !known.has(id));

  expect(hasIgnoredWords ? lost.filter(({ text }) => hasDraftMark(text)) : lost).toEqual([]);
}

async function expectEveryPressToEnd(world: World): Promise<void> {
  adaptlyPost.recover();
  await STEPS.signIn();

  while (world.held.length > 0) {
    await letGo(world, 0);
  }

  for (let round = 0; round < 16; round += 1) {
    await pass(time.FIVE_MINUTES + 1);
    await checkUnconfirmedPosts();
    await runJobs(
      world,
      sentJobs.splice(0).map((body) => ({ attempts: 1, body })),
    );
    adaptlyPost.finishPosts();
  }

  await expectAtMostOnce(world);

  for (const { live, post, state } of await storedVersions(world)) {
    expect(state).not.toBe("sending");
    expect(state === "idle" || post.status === "out").toBe(true);

    if (state === "failed" || state === "idle") {
      expect(live).toBe(0);
    }
  }
}

async function newWorld(): Promise<World> {
  await prisma.contentPost.deleteMany();
  await prisma.contentAccount.deleteMany();
  sentJobs.length = 0;
  adaptlyPost = setUpAdaptlyPost();
  const world: World = {
    accounts: new Map(),
    byHand: [],
    done: [],
    edits: 0,
    events: [],
    hasIgnoredWords: false,
    held: [],
    posts: [],
    queue: [],
  };

  for (const [index, { organizationId }] of organizations.entries()) {
    for (const network of NETWORKS) {
      await connect(world, index, network);
    }

    const { id: storyId } = await seedStory(organizationId);
    const { id } = await seedPost(organizationId, { linkedin: "", x: "" }, { storyId });
    world.posts.push({ id, organizationId });

    for (const network of NETWORKS) {
      const text = tagOf(id, network);
      await contentPostService.saveText({ network, organizationId, postId: id, text });

      for (const { id: accountId, platform } of adaptlyPost.accounts.values()) {
        world.byHand.push({ ...adaptlyPost.posts.store({ accountId, platform, text }) });
      }
    }
  }

  return world;
}

beforeEach(async () => {
  vi.useFakeTimers({ advanceTimeDelta: 1, shouldAdvanceTime: true, toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  organizations = [await seedPaidOrganization(), await seedPaidOrganization()];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

it("publishes a version at most once and leaves no draft behind, whatever gets lost, repeated, late or pressed again", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(stepName, fc.nat(5), fc.nat(5)), { maxLength: 40, size: "max" }),
      async (steps) => {
        const world = await newWorld();

        for (const [name, first, second] of steps) {
          await pass(time.ONE_SECOND);
          await STEPS[name](world, first, second);
          await settleBackgroundWork();
          world.queue.push(...sentJobs.splice(0).map((body) => ({ attempts: 1, body })));
          await expectAtMostOnce(world);
        }

        await expectEveryPressToEnd(world);
        await expectNothingLost(world);
      },
    ),
    {
      numRuns: 60,
      examples: [
        [
          [
            ["press", 0, 0],
            ["loseAnswer", 1, 0],
            ["runJob", 0, 0],
            ["wait", 2, 0],
            ["cron", 0, 0],
            ["runJobsAtOnce", 0, 0],
            ["networksTake", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["timeOut", 1, 4],
            ["runJobsAtOnce", 0, 0],
            ["wait", 1, 0],
            ["wait", 1, 0],
            ["cron", 0, 0],
            ["runJobsAtOnce", 0, 0],
            ["networksRefuse", 0, 0],
            ["hear", 0, 0],
            ["runJob", 0, 0],
            ["tryAgainTwice", 0, 0],
            ["loseAnswer", 3, 0],
            ["runJob", 0, 0],
            ["repeatJob", 0, 1],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["holdJob", 0, 0],
            ["disconnect", 0, 0],
            ["disconnect", 0, 1],
            ["letGo", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["holdJob", 0, 1],
            ["disconnect", 0, 0],
            ["disconnect", 0, 1],
            ["letGo", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["limitRate", 1, 0],
            ["limitRate", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["disconnect", 0, 0],
            ["replaceAccount", 0, 0],
            ["replaceAccount", 0, 1],
            ["runJobsAtOnce", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["holdJob", 0, 0],
            ["wait", 3, 0],
            ["wait", 0, 0],
            ["cron", 0, 0],
            ["runJobsAtOnce", 0, 0],
            ["runJob", 0, 0],
            ["tryAgain", 0, 0],
            ["tryAgain", 0, 1],
            ["runJobsAtOnce", 0, 0],
            ["letGo", 0, 0],
            ["networksTake", 0, 0],
          ],
        ],
      ],
    },
  );
}, 120_000);
