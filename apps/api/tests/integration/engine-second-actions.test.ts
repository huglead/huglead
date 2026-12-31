import { prisma, RejectionCode, repositories, type SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { setTimeout } from "node:timers/promises";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { undoOutcome } from "../../src/engine/outcomes.js";
import { releaseOverdueGrades, storeSignals } from "../../src/engine/signals.js";
import type { NewSignal } from "../../src/engine/sources/adapter.js";
import {
  competitorWording,
  employeeWording,
  LinkedInCommentSchema,
  LinkedInReactionSchema,
  OwnPostSchema,
  toEngagingSignals,
} from "../../src/engine/sources/linkedin-engager.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { env } from "../../src/env.js";
import { addCampaign, changeProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { outcomes } from "../helpers/engine-batch.js";
import { seedLead } from "../helpers/engine-leads.js";
import { deliverJobs, takeJobs } from "../helpers/engine-profile.js";
import {
  newSignal,
  phraseQuery,
  resetEngine,
  seedReadySubscriber,
  type Subscriber,
} from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerGrades, gradeFor, type GraderRequest } from "../helpers/grader.js";
import { comment, daysAgo, person, postUrl, reaction } from "../helpers/linkedin-answers.js";

const { mockReportError } = vi.hoisted(() => ({ mockReportError: vi.fn() }));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: vi.fn(),
}));

interface Action {
  by?: string;
  daysOld?: number;
  employee?: string;
  fit?: number;
  headline?: string;
  intent?: number;
  post: string;
  words?: string;
}

interface Judged {
  fit: number;
  intent: number;
}

const NOW = new Date("2026-12-24T12:00:00.000Z");
const PROPERTY_TIMEOUT_MS = 120_000;
const ROLE_FIT = 75;
const FIT_PER_FACT = 5;
const FACTS = ["seniority", "companyKind", "companySize", "place"] as const;
const COMPETITOR = {
  type: "competitor",
  domain: "orbit.example",
  linkedinUrl: "https://www.linkedin.com/company/orbit-example",
} as const;
const LIKE = { post: "71" };
const COMMENT = { post: "72", words: "Thank you for sharing." };

const judged = new Map<string, Judged>();
let product: Subscriber;
let query: SignalQuery;
let requests: GraderRequest[];

function memberUrl(name: string): string {
  return `https://www.linkedin.com/in/ACoAAExample${name}`;
}

function idOf({ by = "Kim", employee, post, words }: Action): string {
  const id = words === undefined ? `reaction:${post}:ACoAAExample${by}` : `comment:${by}-${post}`;
  return employee === undefined ? id : `${id}:employee`;
}

function toSignals(action: Action): NewSignal[] {
  const { by = "Kim", daysOld = 1, employee, headline, post, words } = action;
  const details = headline === undefined ? {} : { position: headline };
  const read = OwnPostSchema.parse({
    id: post,
    linkedinUrl: postUrl(post),
    content: `Orbit news ${post}`,
    author: { name: "Orbit" },
    postedAt: { timestamp: daysAgo(daysOld) },
    engagement: {},
  });
  const wording =
    employee === undefined
      ? competitorWording(read)
      : employeeWording(read, { name: employee, role: "VP Sales" }, "Orbit");
  const liked = reaction(person(by, { ...details, linkedinUrl: memberUrl(by) }));
  const said = comment(`${by}-${post}`, person(by, details), {
    commentary: words,
    createdAtTimestamp: daysAgo(daysOld),
  });

  return toEngagingSignals(
    read,
    words === undefined
      ? { comments: [], reactions: [LinkedInReactionSchema.parse(liked)] }
      : { comments: [LinkedInCommentSchema.parse(said)], reactions: [] },
    wording,
  );
}

async function store(actions: readonly Action[], from = query): Promise<void> {
  const signals = actions.flatMap((action) => {
    const found = toSignals(action);
    const { fit = 85, intent = 20 } = action;
    found.forEach(({ text }) => judged.set(text, { fit, intent }));
    return found;
  });

  await storeSignals(from, signals, new Date());
}

async function gradeJobs(): Promise<unknown[]> {
  return deliverJobs(takeJobs("signals.grade"));
}

async function grade(actions: readonly Action[], from = query): Promise<void> {
  await store(actions, from);
  const outcomes = await gradeJobs();
  expect(outcomes.filter((outcome) => outcome !== "acknowledged")).toEqual([]);
}

async function shownByLead(by?: string): Promise<string[][]> {
  const ofPerson = by === undefined ? {} : { topSignal: { authorName: `${by} Example` } };
  const leads = await prisma.lead.findMany({ where: { productId: product.id, ...ofPerson } });
  const grades = await repositories.signalGrade.listShownByLeads(
    leads.map(({ campaignId, id }) => ({ campaignId: campaignId ?? product.campaignId, id })),
  );
  const byLead = Map.groupBy(grades, ({ leadId }) => leadId);

  return Array.from(byLead.values(), (ofLead) =>
    ofLead.map(({ signal }) => signal.externalId).toSorted(),
  );
}

async function gradeOf(action: Action) {
  return prisma.signalGrade.findFirstOrThrow({ where: { signal: { externalId: idOf(action) } } });
}

function moveToDay(days: number): void {
  vi.setSystemTime(new Date(NOW.getTime() + days * time.ONE_DAY));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mockReportError.mockClear();
  judged.clear();
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  installFetchRoutes();
  await resetEngine();
  product = await changeProduct((await seedReadySubscriber("tern")).id, {
    exclusions: ["homework"],
  });
  ({ query } = await subscribeProduct({
    kind: "engaging",
    product,
    source: "linkedin",
    spec: COMPETITOR,
  }));
  sentJobs.length = 0;
  requests = answerGrades((asked) =>
    asked.map((signal) => {
      const { fit = 0, intent = 0 } = judged.get(signal.untrusted_text) ?? {};
      const known = FACTS.slice(0, (fit - ROLE_FIT) / FIT_PER_FACT);
      const facts = Object.fromEntries(FACTS.map((fact) => [fact, "unknown"]));
      const matches = Object.fromEntries(known.map((fact) => [fact, "match"]));

      return gradeFor(signal, { ...facts, ...matches, fit, intent, kind: "engaging" });
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  env.OPENROUTER_API_KEY = undefined;
  await resetEngine();
  await prisma.$disconnect();
});

describe("what one action around a competitor makes of a person on D1 (integration)", () => {
  it("is a lead for words that show a need, and none for a like or a polite comment", async () => {
    const wanting = { by: "Ana", intent: 90, post: "71", words: "We need this today." };

    await grade([
      wanting,
      { ...COMMENT, by: "Bea" },
      { by: "Cleo", fit: 95, post: "71" },
      { by: "Dan", employee: "Ada", fit: 95, post: "73" },
    ]);

    await expect(shownByLead()).resolves.toEqual([[idOf(wanting)]]);
  });

  it("is a lead for a follow only with a strong fit", async () => {
    const { query: followers } = await subscribeProduct({
      kind: "engaging",
      product,
      source: "x",
      spec: { type: "followers", domain: "orbit.example", xHandle: "orbit_hq" },
    });
    sentJobs.length = 0;
    const follow = (id: string, fit: number) => {
      const text = `Started following @orbit_hq (orbit.example) on X, ${id}`;
      judged.set(text, { fit, intent: 20 });

      return newSignal(`follow:orbit_hq:${id}:orbit.example`, {
        authorHeadline: "Operations lead",
        authorName: id,
        authorProfileUrl: `https://x.com/${id}`,
        kind: "engaging",
        text,
      });
    };

    await storeSignals(followers, [follow("strong", 85), follow("weaker", 80)], NOW);
    await gradeJobs();

    await expect(shownByLead()).resolves.toEqual([["follow:orbit_hq:strong:orbit.example"]]);
  });
});

describe("a second action by someone who liked a competitor's post on D1 (integration)", () => {
  it.each([
    ["two likes", LIKE, { post: "72" }],
    ["a like and then a comment", LIKE, COMMENT],
    ["a comment and then a like", COMMENT, LIKE],
    ["a like of the page and one under an employee's post", LIKE, { employee: "Ada", post: "73" }],
  ])("makes one lead that shows both, graded days apart: %s", async (_case, earlier, later) => {
    await grade([earlier]);
    await expect(shownByLead()).resolves.toEqual([]);

    moveToDay(10);
    await grade([later]);

    await expect(shownByLead()).resolves.toEqual([[idOf(earlier), idOf(later)].toSorted()]);
    await expect(prisma.lead.findFirstOrThrow()).resolves.toMatchObject({ topScore: 70 });
  });

  it("makes one lead when two jobs grade the actions at the same moment", async () => {
    await store([LIKE]);
    await store([COMMENT]);
    await store([{ post: "73" }]);
    expect(sentJobs).toHaveLength(3);

    await expect(gradeJobs()).resolves.toEqual(["acknowledged", "acknowledged", "acknowledged"]);

    await expect(shownByLead()).resolves.toEqual([
      [idOf(LIKE), idOf(COMMENT), idOf({ post: "73" })].toSorted(),
    ]);
  });

  it("makes one lead when a comment that passes alone is graded while the like gets its lead", async () => {
    const secondLike = { post: "73" };
    const wanting = { ...COMMENT, daysOld: 2, intent: 90 };
    await grade([LIKE]);
    await store([secondLike]);
    const likeJobs = takeJobs("signals.grade");
    await store([wanting]);
    const commentJobs = takeJobs("signals.grade");
    const { lead } = repositories;
    const upsertForPerson = lead.upsertForPerson.bind(lead);
    let commentDelivery: Promise<unknown[]> | undefined;
    vi.spyOn(lead, "upsertForPerson").mockImplementationOnce(async (input) => {
      commentDelivery = deliverJobs(commentJobs);
      await Promise.race([commentDelivery, setTimeout(time.ONE_SECOND)]);
      return upsertForPerson(input);
    });

    await deliverJobs(likeJobs);
    await commentDelivery;

    expect([...outcomes.values()]).toEqual(["acknowledged", "acknowledged"]);
    await expect(prisma.lead.count()).resolves.toBe(1);
    await expect(shownByLead()).resolves.toEqual([
      [LIKE, secondLike, wanting].map(idOf).toSorted(),
    ]);
  });

  it("makes no lead when it is over 30 days old, whichever of the two is older", async () => {
    await grade([LIKE, { ...COMMENT, by: "Pat" }]);

    moveToDay(30);
    await grade([COMMENT, { by: "Pat", post: "71" }]);

    await expect(shownByLead()).resolves.toEqual([]);
  });

  it("makes no lead when a free filter set it aside or another campaign found it", async () => {
    const other = await addCampaign(product);
    const { query: ofOther } = await subscribeProduct({
      kind: "engaging",
      product: other,
      source: "linkedin",
      spec: { ...COMPETITOR, linkedinUrl: `${COMPETITOR.linkedinUrl}-two` },
    });
    sentJobs.length = 0;

    await grade([LIKE, { ...COMMENT, words: "Good for homework." }, { by: "Pat", post: "71" }]);
    await grade([{ ...COMMENT, by: "Pat" }], ofOther);

    await expect(gradeOf(COMMENT)).resolves.toMatchObject({ filterReason: "excluded_word" });
    await expect(gradeOf({ ...COMMENT, by: "Pat" })).resolves.toMatchObject({
      campaignId: other.campaignId,
      score: 46,
    });
    await expect(shownByLead()).resolves.toEqual([]);
  });

  it.each([
    ["making the lead", () => vi.spyOn(repositories.lead, "upsertForPerson")],
    ["showing both actions", () => vi.spyOn(repositories.signalGrade, "linkSecondActions")],
  ] as const)("is finished by the next try when %s failed", async (_case, spyOnStep) => {
    await grade([LIKE]);
    moveToDay(10);
    await store([COMMENT]);
    const jobs: EngineMessage[] = takeJobs("signals.grade");
    spyOnStep().mockRejectedValueOnce(new Error("D1 is down"));

    await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: expect.any(Number) }]);
    const asked = requests.length;
    await expect(deliverJobs(jobs)).resolves.toEqual(["acknowledged"]);

    expect(requests).toHaveLength(asked);
    await expect(shownByLead()).resolves.toEqual([[idOf(LIKE), idOf(COMMENT)].toSorted()]);
  });

  it("is finished by the daily resend when every try failed, though the like is over a week old", async () => {
    await grade([LIKE]);
    moveToDay(10);
    await store([COMMENT]);
    vi.spyOn(repositories.lead, "upsertForPerson").mockRejectedValueOnce(new Error("D1 is down"));
    await expect(gradeJobs()).resolves.toEqual([{ retryAfterSeconds: expect.any(Number) }]);

    moveToDay(11);
    await releaseOverdueGrades();
    await gradeJobs();

    await expect(shownByLead()).resolves.toEqual([[idOf(LIKE), idOf(COMMENT)].toSorted()]);
  });

  it("is looked for once a job, and never for people who cannot have liked a post", async () => {
    const lookup = vi.spyOn(repositories.signalGrade, "listWithSecondAction");
    const { query: posts } = await subscribeProduct(phraseQuery(product, "late invoices"));
    sentJobs.length = 0;

    const author = { authorName: "robin", authorProfileUrl: "https://reddit.com/user/robin" };
    await storeSignals(posts, [newSignal("asks", author)], NOW);
    await gradeJobs();
    expect(lookup).not.toHaveBeenCalled();

    await grade(["Ana", "Bea", "Cleo"].map((by) => ({ by, post: "71" })));
    expect(lookup).toHaveBeenCalledOnce();
  });
});

describe("the leads that one person's actions make on D1 (integration)", () => {
  const POSSIBLE: readonly Action[] = [
    { post: "1" },
    { post: "2" },
    { post: "2", words: "Second, thank you." },
    { post: "3", words: "Third, thank you." },
    { employee: "Ada", post: "4" },
    { employee: "Ada", post: "5" },
    { employee: "Bo", post: "6" },
    { employee: "Ada", post: "4", words: "Fourth, thank you." },
  ];
  const action = fc.record({
    fit: fc.constantFrom(80, 85),
    intent: fc.constantFrom(20, 90),
    job: fc.nat({ max: 2 }),
  });

  function isLike({ words }: Action): boolean {
    return words === undefined;
  }

  function counts(like: Action, other: Action): boolean {
    const isSameEmployee =
      isLike(other) && like.employee !== undefined && other.employee === like.employee;
    return other.post !== like.post && !isSameEmployee;
  }

  function expected(actions: readonly Action[]): string[][] {
    const passing = actions.filter((done) => !isLike(done) && done.intent === 90);
    const behindLikes = actions
      .filter((done) => isLike(done) && done.fit === 85)
      .flatMap((like) => {
        const others = actions.filter((other) => counts(like, other));
        return others.length === 0 ? [] : [like, ...others];
      });
    const shown = new Set([...passing, ...behindLikes].map(idOf));

    return shown.size === 0 ? [] : [[...shown].toSorted()];
  }

  it(
    "do not depend on the order or the jobs in which they are graded",
    async () => {
      let people = 0;

      await fc.assert(
        fc.asyncProperty(
          fc.shuffledSubarray([...POSSIBLE], { minLength: 1 }),
          fc.array(action, { minLength: POSSIBLE.length, maxLength: POSSIBLE.length }),
          async (chosen, details) => {
            people += 1;
            const by = `Kim${String(people)}`;
            const actions = chosen.map((done, index) => {
              const { job = 0, ...judgement } = details[index] ?? {};
              const words = done.words === undefined ? {} : { words: `${by}: ${done.words}` };
              return { ...done, ...judgement, ...words, by, job, post: `${by}-${done.post}` };
            });

            for (const job of [0, 1, 2]) {
              await grade(actions.filter((done) => done.job === job));
            }

            await expect(shownByLead(by)).resolves.toEqual(expected(actions));
          },
        ),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("a like once a rejection is undone on D1 (integration)", () => {
  const CONSULTANT = "Consultant at Example Works";

  async function likeHeldBack(): Promise<string> {
    const seed = {
      lead: { rejectionCode: RejectionCode.wrong_role, status: "rejected" },
      person: { role: "Consultant" },
    } as const;
    const { id } = await seedLead(product, seed);
    await seedLead(product, seed);

    await grade([
      { ...LIKE, headline: CONSULTANT },
      { ...COMMENT, headline: CONSULTANT },
    ]);
    await expect(gradeOf(LIKE)).resolves.toMatchObject({
      filterReason: "like_rejected",
      leadId: null,
      score: 62,
    });

    return id;
  }

  async function jobsOfUndoing(leadId: string): Promise<EngineMessage[]> {
    await undoOutcome(product.organizationId, leadId, "rejected");
    return takeJobs("rejection.changed");
  }

  async function undoRejection(): Promise<void> {
    await deliverJobs(await jobsOfUndoing(await likeHeldBack()));
  }

  it("makes a lead with its second action, which a lesson had held back", async () => {
    await undoRejection();

    await expect(shownByLead("Kim")).resolves.toEqual([[idOf(LIKE), idOf(COMMENT)].toSorted()]);
    await expect(gradeOf(LIKE)).resolves.toMatchObject({ filterReason: null, score: 70 });
  });

  it.each([
    ["making the lead", () => vi.spyOn(repositories.lead, "upsertForPerson")],
    ["finding its second action", () => vi.spyOn(repositories.signalGrade, "linkSecondActions")],
  ])("makes the same lead in the next try when %s fails once", async (_what, spyOnStep) => {
    const jobs = await jobsOfUndoing(await likeHeldBack());
    spyOnStep().mockRejectedValueOnce(new Error("D1 lost"));

    await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: 30 }]);
    await expect(deliverJobs(jobs)).resolves.toEqual(["acknowledged"]);
    await expect(shownByLead("Kim")).resolves.toEqual([[idOf(LIKE), idOf(COMMENT)].toSorted()]);
    await expect(gradeOf(LIKE)).resolves.toMatchObject({ filterReason: null, score: 70 });
  });

  it("stays held back when the rejection that is undone wasn't one that taught it", async () => {
    const { id } = await seedLead(product, {
      lead: { rejectionCode: RejectionCode.wrong_location, status: "rejected" },
    });
    await likeHeldBack();
    await deliverJobs(await jobsOfUndoing(id));

    await expect(shownByLead("Kim")).resolves.toEqual([]);
    await expect(gradeOf(LIKE)).resolves.toMatchObject({
      filterReason: "like_rejected",
      leadId: null,
      score: 62,
    });
  });

  it("keeps a lead at 70 that was lowered meanwhile, and makes none of an old like", async () => {
    const lowered = { filterReason: "like_rejected", score: 62 };
    await grade([
      { by: "Ana", post: "71" },
      { by: "Ana", post: "72" },
      { by: "Pat", post: "71" },
    ]);
    await prisma.signalGrade.updateMany({ data: lowered });
    await prisma.lead.updateMany({ data: { topScore: 62 } });

    await undoRejection();

    await expect(
      prisma.lead.findFirst({ where: { topSignal: { authorName: "Ana Example" } } }),
    ).resolves.toMatchObject({ topScore: 70 });
    await expect(shownByLead("Pat")).resolves.toEqual([]);
    await expect(gradeOf({ by: "Pat", post: "71" })).resolves.toMatchObject({
      leadId: null,
      score: 34,
    });
  });
});
