import { prisma, repositories, type SignalQuery } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileHash } from "../../src/engine/person.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { env } from "../../src/env.js";
import { changeProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { answerTopics, type TopicsRequest } from "../helpers/competitor-employees.js";
import {
  loggedPoll,
  poll,
  pollTimes,
  RETRIED,
  storedIds,
  subscribeTo,
} from "../helpers/engine-poll.js";
import { resetEngine, seedReadySubscriber, storedQuery } from "../helpers/engine-source.js";
import {
  answerFetch,
  installFetchRoutes,
  routeAddress,
  routeFetch,
} from "../helpers/fetch-routes.js";
import {
  answerPeople,
  answerPeopleAfterFullQueue,
  comment,
  commentUrl,
  daysAgo,
  person,
  postUrl,
  queueIsFull,
  reaction,
  tregPage,
} from "../helpers/linkedin-answers.js";
import { COMPLETIONS_URL } from "../helpers/openrouter.js";
import { stillRunning, TregMemory } from "../helpers/treg-memory.js";

const { mockReportError } = vi.hoisted(() => ({ mockReportError: vi.fn() }));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: vi.fn(),
}));

const NOW = new Date("2026-12-24T12:00:00.000Z");
const PAGE_URL = "https://www.linkedin.com/company/orbit-example";
const CONTENT = "Orbit now plans your week.";

let topics: TopicsRequest[];

function post(id: string, publishedAt: number, data: object = {}) {
  return {
    id,
    linkedinUrl: postUrl(id),
    content: CONTENT,
    author: { type: "company", name: "Orbit", linkedinUrl: PAGE_URL },
    postedAt: { timestamp: publishedAt },
    engagement: { likes: 12, comments: 3 },
    ...data,
  };
}

function replayedPage(elements: object[]): Response {
  return Response.json(
    { elements, status: httpStatus.OK },
    {
      headers: {
        "X-Treg-Cost-Micro": "0",
        "X-Treg-Idempotent-Replay": "true",
        "X-Treg-Original-Cost-Micro": "4000",
      },
    },
  );
}

function outage(): Response {
  return Response.json({}, { status: httpStatus.BAD_GATEWAY });
}

function answerPosts(answer: () => Response, company = PAGE_URL): Request[] {
  const params = new URLSearchParams({ company, page: "1" });
  return answerFetch(
    `https://treg.to/call/harvestapi.linkedin.company.posts?${params.toString()}`,
    answer,
  );
}

function answerPost(id: string): Request[][] {
  return [
    answerPeople("comments", id, () => tregPage([comment(`c${id}`, person("Kim"))])),
    answerPeople("reactions", id, () => tregPage([reaction(person("Sam"))])),
  ];
}

function answerActor(actor: string, maxCostUsd: string, items: object[]): Request[] {
  return answerFetch(
    `https://api.apify.com/v2/actors/harvestapi~${actor}/run-sync-get-dataset-items?timeout=90&maxTotalChargeUsd=${maxCostUsd}`,
    () => Response.json(items, { status: httpStatus.CREATED }),
  );
}

async function subscribeCompetitor(linkedinUrl = PAGE_URL): Promise<SignalQuery> {
  const spec = { type: "competitor", domain: "orbit.example", linkedinUrl } as const;
  const query = await subscribeTo("linkedin", spec);
  await prisma.signalQuery.update({
    where: { id: query.id },
    data: { employeesListedAt: NOW, employeesReadAt: NOW },
  });

  return query;
}

function askedAbout({ posts }: TopicsRequest): string[] {
  return posts.map(({ untrusted_text: text }) => text);
}

function keysOf(requests: readonly Request[]): (string | null)[] {
  return requests.map(({ headers }) => headers.get("idempotency-key"));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mockReportError.mockClear();
  env.TREG_TOKEN = "treg-test-token";
  env.APIFY_TOKEN = "apify-test-token";
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  await resetEngine();
  installFetchRoutes();
  topics = answerTopics();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  env.OPENROUTER_API_KEY = undefined;
  await resetEngine();
  await prisma.$disconnect();
});

describe("polling a competitor's LinkedIn posts on D1 (integration)", () => {
  it("stores one signal per person who commented on or reacted to a post", async () => {
    const query = await subscribeCompetitor();
    const { nextRunAt } = await storedQuery(query);
    const longContent = `${"a".repeat(499)}\u{1F680} and more`;
    answerPosts(() => tregPage([post("71", daysAgo(3), { content: longContent })]));
    const comments = answerPeople("comments", "71", () =>
      tregPage([
        comment("c2", person("Kim"), { commentary: "Still slow.", createdAtTimestamp: daysAgo(1) }),
        comment("c1", person("Kim")),
        comment("c3", { name: "Orbit", linkedinUrl: PAGE_URL, author: true }),
        comment("c4", person("Works", { linkedinUrl: "https://www.linkedin.com/company/works" })),
        comment("c5", person("Lee", { linkedinUrl: null })),
      ]),
    );
    const reactions = answerPeople("reactions", "71", () =>
      tregPage([
        reaction(person("Kim", { linkedinUrl: "https://www.linkedin.com/in/ACoAAExampleKim" })),
        reaction(person("Sam", { linkedinUrl: "https://www.linkedin.com/in/ACoAAExampleSam" })),
        reaction(person("Ash", { name: "" })),
      ]),
    );

    await expect(poll(query)).resolves.toBe("acknowledged");

    const quote = `a post by Orbit: ${"a".repeat(499)}`;
    await expect(prisma.signal.findMany({ orderBy: { externalId: "asc" } })).resolves.toMatchObject(
      [
        {
          externalId: "comment:c1",
          source: "linkedin",
          kind: "engaging",
          url: commentUrl("c1"),
          authorName: "Kim Example",
          authorHandle: null,
          authorProfileUrl: "https://linkedin.com/in/kim-example",
          authorMemberUrl: "https://linkedin.com/in/ACoAAExampleKim",
          authorHeadline: "Operations lead at Example Works",
          authorAvatarUrl: "https://media.licdn.com/Kim",
          companyName: null,
          companyDomain: null,
          text: `We just moved away from this.\n\nOn ${quote}`,
          parentUrl: postUrl("71"),
          postedAt: new Date(daysAgo(2)),
        },
        {
          externalId: "reaction:71:ACoAAExampleSam",
          kind: "engaging",
          url: postUrl("71"),
          authorName: "Sam Example",
          authorProfileUrl: "https://linkedin.com/in/ACoAAExampleSam",
          authorMemberUrl: "https://linkedin.com/in/ACoAAExampleSam",
          text: `Reacted to ${quote}`,
          parentUrl: postUrl("71"),
          postedAt: new Date(daysAgo(3)),
        },
      ],
    );
    const keyStart = `${query.id}:${String(nextRunAt.getTime())}:harvestapi.linkedin.post`;
    expect(keysOf(comments)).toEqual([`${keyStart}.comments:71`]);
    expect(keysOf(reactions)).toEqual([`${keyStart}.reactions:71`]);
    expect(reactions[0]?.headers.get("x-treg-route-max-cost")).toBe("0.005");
    await expect(
      prisma.providerUsage.findMany({
        orderBy: { operation: "asc" },
        where: { provider: "treg" },
      }),
    ).resolves.toMatchObject(
      ["company.posts", "post.comments", "post.reactions"].map((name) => ({
        queryId: query.id,
        provider: "treg",
        operation: `harvestapi.linkedin.${name}`,
        units: 1,
        costMicros: 4000,
      })),
    );
  });

  it("reads each post once, when it is two days old", async () => {
    const query = await subscribeCompetitor();
    const twoDaysAgo = daysAgo(2);
    const posts = [
      post("75", twoDaysAgo + 1, { repostedBy: null }),
      post("74", daysAgo(4), { repostedBy: { name: "Orbit" } }),
      post("73", twoDaysAgo, { engagement: { likes: 1, comments: 0 } }),
      post("72", daysAgo(7), { engagement: { likes: 0 } }),
      post("71", daysAgo(7) - 1),
    ];
    answerPosts(() => tregPage(posts));
    const [, reactions73 = []] = answerPost("73");
    const [comments72 = []] = answerPost("72");

    await expect(loggedPoll(query, "posts_read")).resolves.toEqual([
      {
        message: "posts_read",
        queryId: query.id,
        found: 5,
        read: 2,
        skipped: { reposted: 1, too_new: 1, too_old: 1, off_topic: 0, left_for_next_time: 0 },
        comments: 1,
        reactions: 1,
        people: 2,
      },
    ]);
    await expect(storedIds()).resolves.toEqual(["comment:c72", "reaction:73:ACoAAExampleSam"]);
    await expect(prisma.providerUsage.count({ where: { provider: "treg" } })).resolves.toBe(3);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(twoDaysAgo).toISOString(),
    });

    vi.setSystemTime(NOW.getTime() + 1);
    const later = answerPost("75");
    await expect(loggedPoll(query, "posts_read")).resolves.toMatchObject([
      { read: 1, skipped: { read_before: 1, reposted: 1, too_old: 2, left_for_next_time: 0 } },
    ]);
    expect(later.map((requests) => requests.length)).toEqual([1, 1]);
    expect([...reactions73, ...comments72]).toHaveLength(2);

    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(later.map((requests) => requests.length)).toEqual([1, 1]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(twoDaysAgo + 1).toISOString(),
      runCount: 3,
    });
  });

  it("keeps the posts read before a failure, and starts the next poll at the failed one", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() =>
      tregPage(["71", "72", "73", "74"].map((id, index) => post(id, daysAgo(6 - index)))),
    );
    const [comments71 = []] = answerPost("71");
    answerPeople("comments", "72", () => Response.json({ status: httpStatus.NOT_FOUND }));
    answerPeople("reactions", "72", () =>
      Response.json({}, { status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS }),
    );
    answerPost("73");
    answerPeople("reactions", "73", outage);
    const [comments74 = []] = answerPost("74");

    await expect(loggedPoll(query, "posts_read")).resolves.toMatchObject([
      { found: 4, read: 2, skipped: { left_for_next_time: 2 }, people: 2 },
    ]);

    await expect(storedIds()).resolves.toEqual(["comment:c71", "reaction:71:ACoAAExampleSam"]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(5)).toISOString(),
      failureCount: 0,
    });
    expect(comments74).toHaveLength(0);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: httpStatus.BAD_GATEWAY }),
      { extra: { phase: "linkedin_next_post", queryId: query.id, finishedPosts: 2 } },
    );

    answerPost("73");
    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(comments71).toHaveLength(1);
    await expect(storedIds()).resolves.toEqual([
      "comment:c71",
      "comment:c73",
      "comment:c74",
      "reaction:71:ACoAAExampleSam",
      "reaction:73:ACoAAExampleSam",
      "reaction:74:ACoAAExampleSam",
    ]);
  });

  it("tries a post again while the queue is full, and asks under a new key", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() => tregPage([post("71", daysAgo(3))]));
    answerPeople("reactions", "71", () => tregPage([reaction(person("Sam"))]));
    const memory = new TregMemory();
    const comments: Request[] = [];
    let answer = queueIsFull;
    routeAddress("https://treg.to/call/harvestapi.linkedin.post.comments", async (request) => {
      comments.push(request);
      return memory.answerOnce(request, answer);
    });

    await expect(poll(query)).resolves.toEqual(RETRIED);
    await expect(storedIds()).resolves.toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ cursor: null, lastRunAt: null });

    answer = () => tregPage([comment("c71", person("Kim"))]);
    await expect(poll(query)).resolves.toBe("acknowledged");

    await expect(storedIds()).resolves.toEqual(["comment:c71", "reaction:71:ACoAAExampleSam"]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(3)).toISOString(),
    });
    const [key] = keysOf(comments);
    const [second, third] = [2, 3].map((turn) => `${String(key)}:${String(turn)}`);
    expect(keysOf(comments)).toEqual([key, key, second, key, second, third]);
  });

  it("asks again at once for a later post whose people met a full queue, and buys each list once", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() => tregPage([post("71", daysAgo(4)), post("72", daysAgo(3))]));
    answerPost("71");
    const comments = answerPeopleAfterFullQueue("comments", "72", () =>
      tregPage([comment("c72", person("Kim"))]),
    );
    const reactions = answerPeopleAfterFullQueue("reactions", "72", () =>
      tregPage([reaction(person("Sam"))]),
    );

    await expect(poll(query)).resolves.toBe("acknowledged");

    await expect(storedIds()).resolves.toEqual([
      "comment:c71",
      "comment:c72",
      "reaction:71:ACoAAExampleSam",
      "reaction:72:ACoAAExampleSam",
    ]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(3)).toISOString(),
    });
    expect([comments.length, reactions.length]).toEqual([3, 3]);
    await expect(prisma.providerUsage.count({ where: { costMicros: 4000 } })).resolves.toBe(5);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("reads past a post whose people all hide who they are", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() => tregPage([post("71", daysAgo(4)), post("72", daysAgo(3))]));
    answerPeople("comments", "71", () =>
      tregPage([comment("c71", { id: "", name: "LinkedIn Member", linkedinUrl: null })]),
    );
    answerPeople("reactions", "71", () =>
      tregPage([{ id: "urn:li:fsd_reaction:example", reactionType: "LIKE", actor: null }]),
    );
    answerPost("72");

    await expect(poll(query)).resolves.toBe("acknowledged");

    await expect(storedIds()).resolves.toEqual(["comment:c72", "reaction:72:ACoAAExampleSam"]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(3)).toISOString(),
    });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("repeats a delivery with the same keys, reading at most ten posts", async () => {
    const query = await subscribeCompetitor();
    await prisma.signalQuery.update({ where: { id: query.id }, data: { cursor: "page-9" } });
    const ids = Array.from({ length: 11 }, (_, index) => String(80 - index));
    const greeting = post("69", daysAgo(5), { content: "Off topic: happy holidays" });
    const pages = answerPosts(() =>
      tregPage([...ids.map((id, index) => post(id, daysAgo(3) - index * time.ONE_HOUR)), greeting]),
    );
    const people = ids.flatMap(answerPost);
    answerPeople("comments", "70", outage);

    await expect(poll(query)).resolves.toEqual(RETRIED);
    await expect(storedQuery(query)).resolves.toMatchObject({ cursor: "page-9", lastRunAt: null });

    people.push(...answerPost("70"));
    await expect(poll(query)).resolves.toBe("acknowledged");
    const firstKeys = keysOf(people.flat());
    expect(firstKeys).toHaveLength(20);
    await expect(storedIds()).resolves.not.toContain("comment:c80");
    expect(topics).toHaveLength(1);

    await prisma.signalQuery.update({ where: { id: query.id }, data: { cursor: null } });
    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(new Set(keysOf(people.flat()))).toEqual(new Set(firstKeys));
    expect(people.flat()).toHaveLength(40);
    expect(new Set(keysOf(pages)).size).toBe(1);
  });
});

describe("a competitor's LinkedIn posts that are not about its product on D1 (integration)", () => {
  it("are passed over for good, without paying for their people", async () => {
    const query = await subscribeCompetitor();
    const posts = [
      post("74", daysAgo(1.5), { content: "Orbit costs less from today." }),
      post("73", daysAgo(3), { content: "Off topic: win a hoodie" }),
      post("72", daysAgo(4)),
      post("71", daysAgo(5), { content: "Off topic: happy holidays" }),
    ];
    answerPosts(() => tregPage(posts));
    const people = ["71", "72", "73", "74"].map(answerPost);

    await expect(loggedPoll(query, "posts_read")).resolves.toEqual([
      {
        message: "posts_read",
        queryId: query.id,
        found: 4,
        read: 1,
        skipped: { too_new: 1, off_topic: 2, left_for_next_time: 0 },
        comments: 1,
        reactions: 1,
        people: 2,
      },
    ]);
    await expect(storedIds()).resolves.toEqual(["comment:c72", "reaction:72:ACoAAExampleSam"]);

    vi.setSystemTime(NOW.getTime() + time.ONE_DAY);
    await expect(loggedPoll(query, "posts_read")).resolves.toMatchObject([
      { read: 1, skipped: { read_before: 3, off_topic: 0, left_for_next_time: 0 } },
    ]);

    expect(topics.map(askedAbout)).toEqual([
      ["Off topic: happy holidays", CONTENT, "Off topic: win a hoodie"],
      ["Orbit costs less from today."],
    ]);
    expect(people.map((lists) => lists.map(({ length }) => length))).toEqual([
      [0, 0],
      [1, 1],
      [0, 0],
      [1, 1],
    ]);
  });

  it("are off topic without any text, which asks nobody and costs nothing more", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() => tregPage([post("71", daysAgo(3), { content: null })]));
    const people = answerPost("71");

    await expect(loggedPoll(query, "posts_read")).resolves.toMatchObject([
      { found: 1, read: 0, skipped: { off_topic: 1, left_for_next_time: 0 } },
    ]);

    expect(topics).toEqual([]);
    expect(people.flat()).toEqual([]);
    await expect(prisma.providerUsage.findMany()).resolves.toMatchObject([
      { operation: "harvestapi.linkedin.company.posts" },
    ]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(3)).toISOString(),
    });
  });

  it("are not told apart until the model answers, and nothing is read before that", async () => {
    const query = await subscribeCompetitor();
    answerPosts(() =>
      tregPage([
        post("71", daysAgo(4), { content: "Off topic: we are hiring" }),
        post("72", daysAgo(3)),
      ]),
    );
    const people = ["71", "72"].flatMap(answerPost);
    routeFetch(COMPLETIONS_URL, async () => outage());

    await expect(poll(query)).resolves.toEqual(RETRIED);

    expect(people.flat()).toHaveLength(0);
    await expect(storedIds()).resolves.toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ cursor: null, lastRunAt: null });

    answerTopics();
    await expect(poll(query)).resolves.toBe("acknowledged");
    await expect(storedIds()).resolves.toEqual(["comment:c72", "reaction:72:ACoAAExampleSam"]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(3)).toISOString(),
    });
  });

  it("are told apart again when the next try finds another post on the page", async () => {
    const query = await subscribeCompetitor();
    const posts = [post("71", daysAgo(4))];
    answerPosts(() => tregPage(posts));
    answerPost("71");
    answerPost("72");
    answerPeople("comments", "71", outage);
    await expect(poll(query)).resolves.toEqual(RETRIED);

    posts.push(post("72", daysAgo(3), { content: "Orbit has an app now." }));
    answerPost("71");
    await expect(poll(query)).resolves.toBe("acknowledged");

    expect(topics.map(askedAbout)).toEqual([[CONTENT], [CONTENT, "Orbit has an app now."]]);
    await expect(storedIds()).resolves.toEqual([
      "comment:c71",
      "comment:c72",
      "reaction:71:ACoAAExampleSam",
      "reaction:72:ACoAAExampleSam",
    ]);
  });

  it("are told apart by the competitor alone while its only follower is still being set up", async () => {
    const query = await subscribeCompetitor();
    await expect(prisma.product.findFirstOrThrow()).resolves.toMatchObject({ status: "building" });
    answerPosts(() => tregPage([post("71", daysAgo(3))]));
    answerPost("71");

    await expect(poll(query)).resolves.toBe("acknowledged");

    expect(topics).toEqual([
      {
        competitor: { domain: "orbit.example", name: "Orbit" },
        posts: [{ ref: 1, untrusted_text: CONTENT }],
        product: { description: null, painPoints: [] },
      },
    ]);
    await expect(storedIds()).resolves.toEqual(["comment:c71", "reaction:71:ACoAAExampleSam"]);
  });

  it("are read once when they are about the product for one of two followers", async () => {
    const query = await subscribeCompetitor();
    await prisma.productQuery.deleteMany();

    for (const name of ["tern", "wren"]) {
      const { id } = await seedReadySubscriber(name);
      const product = await changeProduct(id, { description: name });
      await subscribeProduct({ kind: "asking", product, source: "linkedin", spec: query.spec });
    }

    sentJobs.length = 0;
    answerPosts(() => tregPage([post("71", daysAgo(4)), post("72", daysAgo(3))]));
    const people = ["71", "72"].map(answerPost);
    topics = answerTopics((posts, { product: { description } }) =>
      posts.map(({ ref }) => ({ ref, isOnTopic: ref === 2 && description === "wren" })),
    );

    await expect(poll(query)).resolves.toBe("acknowledged");

    expect(topics.map(({ product }) => product.description).toSorted()).toEqual(["tern", "wren"]);
    expect(people.map((lists) => lists.map(({ length }) => length))).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });
});

describe("a competitor's LinkedIn posts without treg on D1 (integration)", () => {
  it("reads three posts a poll through Apify, with at most 50 people in each list", async () => {
    const query = await subscribeCompetitor();
    await repositories.providerHealth.suspend({
      now: NOW,
      provider: "treg",
      until: new Date(NOW.getTime() + time.ONE_HOUR),
    });
    const pages = answerActor(
      "linkedin-company-posts",
      "0.05",
      ["71", "72", "73", "74"].map((id, index) => post(id, daysAgo(6 - index))),
    );
    const comments = answerActor("linkedin-post-comments", "0.11", [comment("c1", person("Kim"))]);
    const reactions = answerActor("linkedin-post-reactions", "0.11", [reaction(person("Sam"))]);

    await expect(poll(query)).resolves.toBe("acknowledged");

    await expect(pages[0]?.json()).resolves.toEqual({
      targetUrls: [PAGE_URL],
      maxPosts: 20,
      postedLimit: "week",
      includeReposts: false,
    });
    await expect(Promise.all(comments.map(async (request) => request.json()))).resolves.toEqual(
      ["71", "72", "73"].map((id) => ({
        posts: [postUrl(id)],
        maxItems: 50,
        scrapeReplies: false,
        profileScraperMode: "short",
      })),
    );
    await expect(Promise.all(reactions.map(async (request) => request.json()))).resolves.toEqual(
      ["71", "72", "73"].map((id) => ({
        posts: [postUrl(id)],
        maxItems: 50,
        profileScraperMode: "short",
      })),
    );
    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: new Date(daysAgo(4)).toISOString(),
    });

    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(comments).toHaveLength(4);
    await expect(storedIds()).resolves.toEqual([
      "comment:c1",
      "reaction:71:ACoAAExampleSam",
      "reaction:72:ACoAAExampleSam",
      "reaction:73:ACoAAExampleSam",
      "reaction:74:ACoAAExampleSam",
    ]);
  });

  it("moves to Apify when only the comments are down, though treg replays the posts it sold", async () => {
    const query = await subscribeCompetitor();
    const posts = [post("71", daysAgo(3))];
    const pages = answerPosts(() => (pages.length === 1 ? tregPage(posts) : replayedPage(posts)));
    const comments = answerPeople("comments", "71", outage);
    answerActor("linkedin-post-comments", "0.11", [comment("c1", person("Kim"))]);
    answerActor("linkedin-post-reactions", "0.11", [reaction(person("Sam"))]);

    await expect(pollTimes(3, query)).resolves.toEqual([RETRIED, RETRIED, "acknowledged"]);

    expect(comments).toHaveLength(3);
    await expect(storedIds()).resolves.toEqual(["comment:c1", "reaction:71:ACoAAExampleSam"]);
    await expect(repositories.providerHealth.find("treg")).resolves.toMatchObject({
      suspendedUntil: new Date(NOW.getTime() + time.ONE_HOUR),
    });
  });

  it("moves to Apify when the comments time out, asking for them once per try", async () => {
    const query = await subscribeCompetitor();
    const posts = [post("71", daysAgo(3))];
    const pages = answerPosts(() => (pages.length === 1 ? tregPage(posts) : replayedPage(posts)));
    let isRunning = false;
    const comments = answerPeople("comments", "71", () => {
      if (isRunning) {
        return stillRunning();
      }

      isRunning = true;
      throw new DOMException("timed out", "TimeoutError");
    });
    answerActor("linkedin-post-comments", "0.11", [comment("c1", person("Kim"))]);
    answerActor("linkedin-post-reactions", "0.11", [reaction(person("Sam"))]);

    for (const result of [RETRIED, RETRIED, "acknowledged"]) {
      isRunning = false;
      await expect(poll(query)).resolves.toEqual(result);
    }

    expect(comments).toHaveLength(3);
    await expect(storedIds()).resolves.toEqual(["comment:c1", "reaction:71:ACoAAExampleSam"]);
  });

  it("opts a person out when treg refuses their profile, and asks nobody about them again", async () => {
    const profile = "https://www.linkedin.com/in/ACoAAExampleRobin";
    const query = await subscribeCompetitor(profile);
    const refused = answerPosts(
      () =>
        Response.json(
          { detail: { error: "opted_out" } },
          {
            status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS,
            headers: { "X-Treg-Error": "1" },
          },
        ),
      profile,
    );

    await expect(poll(query)).resolves.toBe("acknowledged");
    const hash = profileHash("https://linkedin.com/in/ACoAAExampleRobin");
    await expect(repositories.removedPerson.findExisting([hash])).resolves.toEqual(new Set([hash]));

    await repositories.providerHealth.suspend({
      now: NOW,
      provider: "treg",
      until: new Date(NOW.getTime() + time.ONE_HOUR),
    });
    const backup = answerActor("linkedin-company-posts", "0.05", []);
    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(refused).toHaveLength(1);
    expect(backup).toHaveLength(0);
  });
});
