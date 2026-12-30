import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { setUpAdaptlyPost } from "../helpers/content-accounts.js";
import { batchOf, delivery } from "../helpers/engine-batch.js";
import type { FakeAdaptlyPost } from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";

const { prisma, repositories } = await import("@huglead/db");
const { contentPostingService, contentPostService } = await import("../../src/services/index.js");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { sendDuePosts } = await import("../../src/engine/content-posts/due-posts.js");
const { connectAtFake, seedPost } = await import("../helpers/content-posts.js");

type Turn = () => Promise<void>;

interface PostPlace {
  id: string;
  organizationId: string;
  userId: string;
}

interface StepsAtOnce {
  order: readonly number[];
  steps: ReadonlyArray<keyof typeof STEPS>;
}

interface Round {
  order: number[];
  steps: (keyof typeof STEPS)[];
  waitMs: number;
}

interface Done {
  ended: number;
  isCounted: boolean;
  name: keyof typeof STEPS;
  started: number;
}

const NOW = new Date("2027-01-12T09:00:00.000Z");
const HALF_HOUR = 30 * time.ONE_MINUTE;

// Every statement of the steps that run at once waits here, and the test picks whose comes next.
class Turns {
  public count = 0;

  private readonly waiting: Turn[] = [];

  public inTurn<TInput extends unknown[], T>(
    run: (...input: TInput) => Promise<T>,
  ): (...input: TInput) => Promise<T> {
    return async (...input) => {
      const { promise, reject, resolve } = Promise.withResolvers<T>();
      this.waiting.push(async () => run(...input).then(resolve, reject));
      return promise;
    };
  }

  public async letGo(work: ReadonlyArray<Promise<unknown>>, order: readonly number[]) {
    let running = work.length;
    const ended = work.map(async (one) => one.finally(() => (running -= 1)));

    for (let turn = 0; running > 0;) {
      await new Promise((resolve) => setImmediate(resolve));
      const [next] = this.waiting.splice((order[turn] ?? 0) % (this.waiting.length || 1), 1);

      if (next !== undefined) {
        turn += 1;
        this.count += 1;
        await next();
      }
    }

    await Promise.all(ended);
  }
}

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;
let turns: Turns;
let sent: number[];
let plannedFor: number;
let leftEarly: boolean;

function schedule(ahead: number) {
  return async (post: PostPlace) =>
    contentPostingService.schedule({ ...post, scheduledAt: new Date(Date.now() + ahead) });
}

const STEPS = {
  cron: async () => sendDuePosts(),
  discard: async (post) => contentPostService.discard(post),
  edit: async ({ id: postId, organizationId }) =>
    contentPostService.saveText({
      network: "x",
      organizationId,
      postId,
      text: `Edited at turn ${String(turns.count)}`,
    }),
  post: async (post) => contentPostingService.publish(post),
  schedule: schedule(HALF_HOUR),
  scheduleLater: schedule(time.ONE_HOUR),
  unschedule: async (post) => contentPostingService.unschedule(post),
} satisfies Record<string, (post: PostPlace) => Promise<void>>;

const SENDING_STEPS: ReadonlyArray<keyof typeof STEPS> = ["post", "schedule", "scheduleLater"];
const TAKING_BACK_STEPS: ReadonlyArray<keyof typeof STEPS> = ["discard", "unschedule"];

const step = fc.oneof(
  { arbitrary: fc.constantFrom("schedule", "scheduleLater", "unschedule"), weight: 3 },
  { arbitrary: fc.constantFrom("cron", "discard", "edit", "post"), weight: 1 },
) satisfies fc.Arbitrary<keyof typeof STEPS>;

const round = fc.record({
  order: fc.array(fc.nat(5), { maxLength: 24, size: "max" }),
  steps: fc.array(step, { maxLength: 3 }).map((steps) => ["cron" as const, ...steps]),
  waitMs: fc.constantFrom(0, HALF_HOUR, HALF_HOUR, time.ONE_HOUR, 3 * time.ONE_HOUR),
});

// The cron job has found the post due when it gets a later time: it may not leave before that. Few
// random rounds get there, so these are always run, one for each statement that can come first.
const MOVED_WHILE_DUE = [0, 1, 2, 3, 4, 5].map((first): [Round[]] => [
  [
    { order: [], steps: ["schedule"], waitMs: 0 },
    { order: [first], steps: ["cron", "schedule"], waitMs: HALF_HOUR },
  ],
]);

async function runJobs(): Promise<void> {
  await consumeEngineBatch(
    batchOf(...sentJobs.splice(0).map((job, index) => delivery(`job_${String(index)}`, job))),
  );
  adaptlyPost.finishPosts();
}

async function stored({ id }: PostPlace) {
  return prisma.contentPost.findUniqueOrThrow({ where: { id }, include: { versions: true } });
}

async function newPost(): Promise<PostPlace> {
  await prisma.contentPost.deleteMany();
  await prisma.contentAccount.deleteMany();
  vi.setSystemTime(NOW);
  sentJobs.length = 0;
  sent = [];
  plannedFor = Infinity;
  leftEarly = false;
  turns = new Turns();
  adaptlyPost = setUpAdaptlyPost();
  await connectAtFake(adaptlyPost, organization, "linkedin");
  await connectAtFake(adaptlyPost, organization, "x");
  const { member, organizationId } = organization;
  const { id } = await seedPost(organizationId, { linkedin: "Written", x: "Written" });

  return { id, organizationId, userId: member.id };
}

async function runAtOnce(post: PostPlace, { order, steps }: StepsAtOnce): Promise<Done[]> {
  const started = turns.count;
  const done: Done[] = [];
  await turns.letGo(
    steps.map(async (name) => {
      const [{ status }] = await Promise.allSettled([STEPS[name](post)]);
      done.push({ ended: turns.count, isCounted: status === "fulfilled", name, started });
    }),
    order,
  );

  return done;
}

function expectTakenBack(done: readonly Done[]): void {
  const [sentAt = Infinity] = sent;

  for (const step of done.filter(({ name }) => name !== "cron")) {
    expect(step.isCounted && step.started >= sentAt).toBe(false);
  }

  for (const { started } of done.filter(
    ({ isCounted, name }) => isCounted && TAKING_BACK_STEPS.includes(name),
  )) {
    const isAskedAgain = done.some(
      ({ ended, isCounted, name }) => isCounted && SENDING_STEPS.includes(name) && ended > started,
    );
    expect(sentAt === Infinity || isAskedAgain).toBe(true);
  }
}

async function expectSentOnce(post: PostPlace): Promise<void> {
  const { discardedAt, status, versions } = await stored(post);
  const { live } = adaptlyPost.posts;

  expect(leftEarly).toBe(false);
  expect(sent.length).toBeLessThanOrEqual(1);
  expect(status === "out" && discardedAt === null).toBe(sent.length === 1);
  expect(live.map(({ text }) => text).toSorted()).toEqual(
    sent.length === 0 ? [] : versions.map(({ text }) => text).toSorted(),
  );
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  organization = await seedPaidOrganization();
  const { contentAccount, contentPost, contentSettings, contentVersion } = repositories;
  const inTurn: Turns["inTurn"] =
    (run) =>
    async (...input) =>
      turns.inTurn(run)(...input);
  const statements = {
    discard: inTurn(contentPost.discard.bind(contentPost)),
    find: inTurn(contentPost.findOfOrganization.bind(contentPost)),
    include: inTurn(contentVersion.includeNetworks.bind(contentVersion)),
    leave: inTurn(contentPost.leave.bind(contentPost)),
    listAccounts: inTurn(contentAccount.listConnected.bind(contentAccount)),
    listDue: inTurn(contentPost.listDue.bind(contentPost)),
    miss: inTurn(contentPost.missOverdue.bind(contentPost)),
    publish: inTurn(contentPost.publish.bind(contentPost)),
    returnUnsent: inTurn(contentPost.returnUnsentToDrafts.bind(contentPost)),
    saveText: inTurn(contentVersion.saveText.bind(contentVersion)),
    schedule: inTurn(contentPost.schedule.bind(contentPost)),
    settings: inTurn(contentSettings.findByOrganizationId.bind(contentSettings)),
    startSending: inTurn(contentVersion.startSending.bind(contentVersion)),
    unschedule: inTurn(contentPost.unschedule.bind(contentPost)),
  };

  vi.spyOn(contentPost, "discard").mockImplementation(statements.discard);
  vi.spyOn(contentPost, "findOfOrganization").mockImplementation(statements.find);
  vi.spyOn(contentPost, "leave").mockImplementation(async (...input) => {
    const hasLeft = await statements.leave(...input);
    leftEarly = leftEarly || (hasLeft && plannedFor > Date.now());

    return hasLeft;
  });
  vi.spyOn(contentPost, "listDue").mockImplementation(statements.listDue);
  vi.spyOn(contentPost, "missOverdue").mockImplementation(statements.miss);
  vi.spyOn(contentPost, "publish").mockImplementation(statements.publish);
  vi.spyOn(contentPost, "returnUnsentToDrafts").mockImplementation(statements.returnUnsent);
  vi.spyOn(contentPost, "schedule").mockImplementation(async (place, plan) => {
    const isPlanned = await statements.schedule(place, plan);
    plannedFor = isPlanned ? plan.scheduledAt.getTime() : plannedFor;

    return isPlanned;
  });
  vi.spyOn(contentPost, "unschedule").mockImplementation(statements.unschedule);
  vi.spyOn(contentVersion, "includeNetworks").mockImplementation(statements.include);
  vi.spyOn(contentVersion, "saveText").mockImplementation(statements.saveText);
  vi.spyOn(contentVersion, "startSending").mockImplementation(async (...input) => {
    const hasStarted = await statements.startSending(...input);

    if (hasStarted) {
      sent.push(turns.count);
    }

    return hasStarted;
  });
  vi.spyOn(contentAccount, "listConnected").mockImplementation(statements.listAccounts);
  vi.spyOn(contentSettings, "findByOrganizationId").mockImplementation(statements.settings);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

it("sends a post once, and never after it was taken back, however the steps interleave", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(round, { maxLength: 8, minLength: 1 }), async (rounds) => {
      const post = await newPost();
      const done: Done[] = [];

      for (const { waitMs, ...atOnce } of rounds) {
        vi.setSystemTime(Date.now() + waitMs);
        done.push(...(await runAtOnce(post, atOnce)));
        await runJobs();
        expectTakenBack(done);
        await expectSentOnce(post);
      }

      const { discardedAt, scheduledAt, status } = await stored(post);

      if (status === "scheduled" && discardedAt === null) {
        vi.setSystemTime(Math.max(Date.now(), scheduledAt.getTime()));
        const isLate = Date.now() - scheduledAt.getTime() > time.ONE_HOUR + time.FIVE_MINUTES;
        await runAtOnce(post, { order: [], steps: ["cron"] });
        await runJobs();
        await expectSentOnce(post);
        expect(sent).toHaveLength(isLate ? 0 : 1);
      }
    }),
    { examples: MOVED_WHILE_DUE, numRuns: 60 },
  );
}, 120_000);
