import type { ContentNetwork } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { setUpAdaptlyPost } from "../helpers/content-accounts.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import type { FakePost } from "../helpers/fake-adaptlypost-posts.js";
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
const { checkUnconfirmedPosts, checkUnsurePosts } =
  await import("../../src/engine/content-posts/unconfirmed-posts.js");
const { deleteLeftoverDrafts } = await import("../../src/engine/content-posts/leftover-drafts.js");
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
  byHand: Map<string, string>;
  done: EngineMessage[];
  edits: number;
  events: AdaptlyPostEvent[];
  held: Array<() => Promise<void>>;
  movedByHand: Set<string>;
  posts: Array<{ id: string; organizationId: string }>;
  publishedByHand: Set<string>;
  queue: QueuedJob[];
}

type Step = (world: World, first: number, second: number) => Promise<void>;

const NETWORKS = ["linkedin", "x"] as const satisfies readonly ContentNetwork[];
const PLATFORMS = { linkedin: "LINKEDIN", x: "TWITTER" } as const;
const OPERATIONS = [
  "POST social-posts",
  "POST publish",
  "GET social-posts",
  "DELETE social-posts",
] as const satisfies readonly FakeOperation[];
const BEFORE_PUBLISHING = [
  "POST social-posts",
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
const REPORTED_WITHIN_MS = 110 * time.ONE_SECOND;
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

async function cleanUp({ byHand }: World): Promise<void> {
  const discardedAt = { lt: new Date(Date.now() - time.ONE_DAY) };
  const discarded = await prisma.contentPost.findMany({ where: { discardedAt } });
  await deleteLeftoverDrafts();

  for (const [id, text] of byHand) {
    if (discarded.some((post) => text.startsWith(post.id)) && !adaptlyPost.posts.stored.has(id)) {
      byHand.delete(id);
    }
  }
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
  morning: async () => checkUnsurePosts(),
  cleanUp: async (world) => cleanUp(world),
  writeByHand: async ({ byHand }, index) => {
    const drafts = [...adaptlyPost.posts.stored.values()].filter(({ status }) =>
      ["DRAFT", "FAILED"].includes(status),
    );
    const post = at(drafts.toReversed(), index);
    Object.assign(post, { errorMessage: null, status: "DRAFT", text: `${post.text} by hand` });
    byHand.set(post.id, post.text);
  },
  publishByHand: async ({ held, publishedByHand }, index) => {
    const betweenTries = { publishAskedAt: null, state: "sending" } as const;
    const unsent = await prisma.contentVersion.findMany({
      where: { OR: [{ state: "failed" }, ...(held.length === 0 ? [betweenTries] : [])] },
    });
    const all = [...adaptlyPost.posts.stored.values()];
    const drafts = unsent.flatMap(({ network, postId }) => {
      const ofVersion = all.filter(({ text }) => text.startsWith(tagOf(postId, network)));
      const isLeaving = ofVersion.some(({ status }) => status !== "DRAFT" && status !== "FAILED");
      return isLeaving
        ? []
        : ofVersion.filter(
            ({ accountId, id, status }) =>
              status === "DRAFT" &&
              adaptlyPost.accounts.has(accountId) &&
              adaptlyPost.answeredPosts.has(id),
          );
    });

    if (drafts.length > 0) {
      const post = at(drafts, index);
      post.status = "PENDING";
      publishedByHand.add(post.id);
    }
  },
  moveByHand: async ({ movedByHand, publishedByHand }, index) => {
    const leaving = [...adaptlyPost.posts.stored.values()].filter(
      ({ id, status }) => publishedByHand.has(id) && !movedByHand.has(id) && status === "PENDING",
    );

    if (leaving.length > 0) {
      const post = at(leaving, index);
      post.platform = post.platform === "LINKEDIN" ? "TWITTER" : "LINKEDIN";
      movedByHand.add(post.id);
    }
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
      adaptlyPost.posts.forgottenAccounts.add(adaptlyAccountId);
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
    arbitrary: fc.constantFrom("breakDown", "limitRate", "loseAnswer", "timeOut"),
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
      "morning",
      "moveByHand",
      "pressTwice",
      "publishByHand",
      "refuseKey",
      "refuseText",
      "restore",
      "signIn",
      "signOut",
      "tryAgainTwice",
      "writeByHand",
    ),
    weight: 2,
  },
) satisfies fc.Arbitrary<keyof typeof STEPS>;

function liveCount(postId: string, network: ContentNetwork): number {
  return adaptlyPost.posts.live.filter(
    ({ platform, text }) =>
      platform === PLATFORMS[network] && text.startsWith(tagOf(postId, network)),
  ).length;
}

async function storedVersions({ posts }: World) {
  const versions = await prisma.contentVersion.findMany({
    where: { postId: { in: posts.map(({ id }) => id) } },
    include: { post: true },
  });

  return versions.map((version) => ({
    ...version,
    live: liveCount(version.postId, version.network),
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

  for (const [id, text] of world.byHand) {
    expect(adaptlyPost.posts.stored.get(id)?.text).toBe(text);
  }
}

async function expectEveryPressToEnd(world: World): Promise<void> {
  adaptlyPost.recover();
  adaptlyPost.posts.forgottenAccounts.clear();
  await STEPS.signIn();

  while (world.held.length > 0) {
    await letGo(world, 0);
  }

  if (world.movedByHand.size > 0) {
    await pass(time.ONE_DAY);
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

  const isByHand = ({ network, postId }: { network: ContentNetwork; postId: string }) =>
    [...world.publishedByHand].some((id) =>
      adaptlyPost.posts.stored.get(id)?.text.startsWith(tagOf(postId, network)),
    );

  for (const version of await storedVersions(world)) {
    const { live, post, state } = version;
    expect(state).not.toBe("sending");
    expect(state === "idle" || post.status === "out").toBe(true);

    if ((state === "failed" || state === "idle") && !isByHand(version)) {
      expect(live).toBe(0);
    }
  }
}

async function expectNoDraftForgotten(world: World): Promise<void> {
  const { answeredPosts, posts } = adaptlyPost;
  const left = () =>
    [...posts.stored.values()].filter(
      ({ id, status }) =>
        answeredPosts.has(id) &&
        !world.movedByHand.has(id) &&
        (status === "DRAFT" || status === "FAILED"),
    );
  const old = await prisma.contentOldPost.findMany();
  const held = await prisma.contentVersion.findMany({ where: { adaptlyPostId: { not: null } } });
  const known = [...old.map(({ id }) => id), ...held.map(({ adaptlyPostId }) => adaptlyPostId)];
  expect(known).toEqual(expect.arrayContaining(left().map(({ id }) => id)));

  for (const index of world.posts.keys()) {
    await attemptTo(discard(world, index));
  }

  await pass(time.ONE_DAY + 1);
  await deleteLeftoverDrafts();
  const discarded = await prisma.contentPost.findMany({ where: { discardedAt: { not: null } } });
  expect(left().filter(({ text }) => discarded.some(({ id }) => text.startsWith(id)))).toEqual([]);
}

async function newWorld(): Promise<World> {
  await prisma.contentPost.deleteMany();
  await prisma.contentAccount.deleteMany();
  sentJobs.length = 0;
  adaptlyPost = setUpAdaptlyPost();
  const world: World = {
    accounts: new Map(),
    byHand: new Map(),
    done: [],
    edits: 0,
    events: [],
    held: [],
    movedByHand: new Set(),
    posts: [],
    publishedByHand: new Set(),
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
    }

    for (const { id: accountId, platform } of adaptlyPost.accounts.values()) {
      const text = `${platform} by hand`;
      const { id: writtenId } = adaptlyPost.posts.store({ accountId, platform, text });
      world.byHand.set(writtenId, text);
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

async function expectAnyStepsToHold(): Promise<void> {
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
        await expectNoDraftForgotten(world);
      },
    ),
    {
      numRuns: 60,
      plugins: [fc.interruptAfterTimeLimit(REPORTED_WITHIN_MS, { failOnInterrupt: true })],
      examples: [
        [
          [
            ["press", 0, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["publishByHand", 0, 0],
            ["tryAgain", 0, 0],
            ["tryAgain", 0, 1],
            ["runJobsAtOnce", 0, 0],
            ["moveByHand", 0, 0],
            ["wait", 2, 0],
            ["cron", 0, 0],
            ["runJobsAtOnce", 0, 0],
            ["networksTake", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["tryAgain", 0, 0],
            ["runJob", 0, 0],
            ["publishByHand", 0, 0],
            ["networksTake", 0, 0],
            ["replaceAccount", 0, 0],
            ["tryAgain", 0, 0],
            ["runJob", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["tryAgain", 0, 0],
            ["runJob", 0, 0],
            ["publishByHand", 1, 0],
            ["networksTake", 0, 0],
            ["replaceAccount", 0, 0],
            ["tryAgain", 0, 0],
            ["runJob", 0, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["writeByHand", 0, 0],
            ["cleanUp", 0, 0],
            ["writeByHand", 1, 0],
            ["tryAgain", 0, 0],
            ["tryAgain", 0, 1],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["limitRate", 1, 0],
            ["limitRate", 1, 0],
            ["runJobsAtOnce", 0, 0],
            ["writeByHand", 0, 0],
            ["writeByHand", 1, 0],
          ],
        ],
        [
          [
            ["press", 0, 0],
            ["refuseKey", 1, 0],
            ["refuseKey", 1, 0],
            ["runJobTwice", 0, 0],
            ["runJobTwice", 0, 0],
          ],
        ],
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
            ["loseAnswer", 2, 0],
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
}

it(
  "publishes a version at most once and loses no words a person wrote, whatever gets lost, repeated, late or pressed again",
  { retry: 0, timeout: time.TWO_MINUTES },
  expectAnyStepsToHold,
);
