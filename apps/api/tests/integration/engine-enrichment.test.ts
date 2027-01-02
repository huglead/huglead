import { type Person, prisma, repositories, type SignalSource } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import type { EngineMessageOf } from "../../src/engine/messages.js";
import { personKey, profileHash, removePerson } from "../../src/engine/person.js";
import type { NewSignal } from "../../src/engine/sources/adapter.js";
import { env } from "../../src/env.js";
import { storageService } from "../../src/services/storage.service.js";
import { sentJobs, SHRUNK_IMAGE, env as workerEnv } from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import {
  newSignal,
  resetEngine,
  seedSubscriber,
  type Subscriber,
} from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { imageBytes } from "../helpers/image-bytes.js";
import { queueIsFull } from "../helpers/linkedin-answers.js";
import {
  answerLinkedIn,
  answerNoPersonSearch,
  COMPANY_URL,
  LINKEDIN_URL,
  linkedInAnswer,
  linkedInProfileCall,
  MEMBER_URL,
  PROFILE_OPERATION,
  REDDIT_URL,
  X_URL,
} from "../helpers/person-lookups.js";
import { answerImage, answerPage, clearPages } from "../helpers/pinned-pages.js";
import { NOTHING_PARSED, redditPage, redditUser, SCRAPE_URL } from "../helpers/reddit-answers.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { linkedin, reddit } = engineConstants.profileLookups;
const NINETY_DAYS = 3 * time.THIRTY_DAYS;
const PHOTO = "https://media.licdn.com/dms/image/robin";
const LOGO = "https://media.licdn.com/dms/image/orbit";
const X_PHOTO = "https://pbs.twimg.com/profile_images/1/robin_200x200.jpg";
const REDDIT_PHOTO = "https://styles.redditmedia.com/robin.png";
const COMPANY_PAGE = "https://linkedin.com/company/orbit";
const COMPANY_SEARCH = "https://treg.to/call/harvestapi.linkedin.company.search";

const ROBIN = {
  id: "ACoAAExampleRobin",
  publicIdentifier: "Robin-Orbit",
  firstName: "Robin\u200B",
  lastName: "Orbit",
  headline: "Operations at Orbit, see https://www.orbit.example/",
  photo: PHOTO,
  location: { linkedinText: "Greater Lisbon", parsed: { text: "Lisbon, Portugal" } },
  currentPosition: [
    {
      position: "Operations Director",
      companyName: "Orbit",
      companyUniversalName: "orbit",
      companyLogo: { url: LOGO },
    },
    { position: "Mentor", companyName: "Elsewhere" },
  ],
  experience: [],
};
const STORED_ROBIN = {
  name: "Robin Orbit",
  role: "Operations Director",
  company: "Orbit",
  headline: "Operations at Orbit, see orbit.example",
  location: "Lisbon, Portugal",
  linkedinUrl: LINKEDIN_URL,
};

let product: Subscriber;
let personSearches: Request[][];

function redditAnswer(parsed: unknown): Response {
  return Response.json({ parsed }, { headers: { "X-Credits-Used": "1" } });
}

function answerReddit(user: object = { avatar_url: REDDIT_PHOTO, bio: "Fixes bikes" }): Request[] {
  return answerFetch(SCRAPE_URL, () => redditUser(user));
}

const NETWORKS = {
  LinkedIn: {
    source: "linkedin",
    profileUrl: LINKEDIN_URL,
    operation: PROFILE_OPERATION,
    monthlyMaxMicros: linkedin.monthlyMaxMicros,
    maxCostMicros: linkedin.maxCostMicros,
    provider: "treg",
    key: "TREG_TOKEN",
    url: linkedInProfileCall(),
    find: () => answerLinkedIn({ ...ROBIN, currentPosition: [] }),
    miss: () => linkedInAnswer(null),
    failCode: null,
    fail: () =>
      Response.json(
        {},
        { headers: { "X-Treg-Cost-Micro": "4000", "X-Treg-Upstream-Failed": "true" } },
      ),
  },
  Reddit: {
    source: "reddit",
    profileUrl: REDDIT_URL,
    operation: reddit.operation,
    monthlyMaxMicros: reddit.monthlyMaxMicros,
    maxCostMicros: reddit.maxCostMicros,
    provider: "context_dev",
    key: "CONTEXT_DEV_API_KEY",
    url: SCRAPE_URL,
    find: () => answerReddit(),
    miss: () => redditAnswer({ success: false, error_code: "NOT_FOUND" }),
    failCode: "INPUT_VALIDATION_ERROR",
    fail: () => redditAnswer({ success: false, error_code: "INPUT_VALIDATION_ERROR" }),
  },
} as const;
const networks = Object.entries(NETWORKS).map(([network, data]) => ({ network, ...data }));

async function seedLead(
  source: SignalSource,
  signal: Partial<NewSignal>,
  owner: Subscriber = product,
) {
  const topSignal = await prisma.signal.create({
    data: { ...newSignal(randomUUID(), signal), source },
  });

  return prisma.lead.create({
    data: {
      organizationId: owner.organizationId,
      campaignId: owner.id,
      productId: owner.id,
      personKey: personKey(topSignal),
      topSignalId: topSignal.id,
      topScore: 80,
      messages: {},
    },
  });
}

async function seedLeadOfAnotherProduct(source: SignalSource, signal: Partial<NewSignal>) {
  return seedLead(source, signal, await seedSubscriber("enrichment"));
}

async function enrich(
  { id: leadId }: { id: string },
  { attempt = 1, ...data }: Partial<EngineMessageOf<"lead.enrich">> & { attempt?: number } = {},
) {
  const id = randomUUID();
  await consumeEngineBatch(
    batchOf(delivery(id, { type: "lead.enrich", leadId, ...data }, attempt)),
  );
  return outcomes.get(id);
}

async function stored({ id }: { id: string }) {
  return prisma.lead.findUniqueOrThrow({
    where: { id },
    include: { person: { include: { employer: true } } },
  });
}

async function storePerson(profileUrl: string, data: Partial<Person>): Promise<void> {
  await prisma.person.create({ data: { profileUrl, ...data } });
}

async function expectReady(...leads: ReadonlyArray<{ id: string }>): Promise<void> {
  expect(sentJobs).toEqual([]);

  for (const lead of leads) {
    await expect(stored(lead)).resolves.toMatchObject({ status: "ready" });
  }
}

function refusal(status: number): () => Response {
  return () => new Response(null, { status });
}

beforeEach(async () => {
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  clearPages();
  await resetEngine();
  await prisma.company.deleteMany();
  personSearches = answerNoPersonSearch();
  answerFetch(COMPANY_URL, () => Response.json({ output: {} }));
  ["Orbit", "Orbit+Labs"].forEach((name) => {
    answerFetch(`${COMPANY_SEARCH}?search=${name}&page=1`, () => Response.json({ elements: [] }));
  });
  [PHOTO, LOGO, X_PHOTO, REDDIT_PHOTO].forEach((url) => answerImage(url));
  product = await seedSubscriber("enrichment");
});

afterEach(() => {
  expect(personSearches).toEqual([[], []]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("looking up the person behind a lead of a paying organization on D1 (integration)", () => {
  it.each([
    { address: "public handle", profileUrl: LINKEDIN_URL },
    { address: "member id", profileUrl: MEMBER_URL },
  ])("asks LinkedIn once for a person known by $address", async ({ profileUrl }) => {
    const requests = answerLinkedIn(ROBIN, profileUrl);
    const lead = await seedLead("linkedin", {
      authorProfileUrl: profileUrl,
      authorHeadline: "An older headline",
    });

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("X-Treg-Route-Max-Cost")).toBe("0.005");
    const { companyKey, contactKey, person, personKey: key, searchKey } = await stored(lead);
    expect(key).toBe(profileUrl);
    expect({ companyKey, contactKey, searchKey }).toEqual({
      companyKey: "orbit",
      contactKey: "robin orbit",
      searchKey: "robin orbit\noperations director\norbit",
    });
    expect(person).toMatchObject({
      ...STORED_ROBIN,
      profileUrl,
      xUrl: null,
      email: null,
      enrichedAt: expect.any(Date),
      contactCheckedAt: null,
      employer: { linkedinUrl: COMPANY_PAGE },
    });
    expect(person?.avatarUrl).toMatch(
      new RegExp(`^${env.CDN_URL}/people/${String(person?.id)}/[\\w-]+\\.jpg$`),
    );
    expect(person?.employer?.logoUrl).toMatch(
      new RegExp(`^${env.CDN_URL}/companies/${String(person?.companyId)}/[\\w-]+\\.jpg$`),
    );
    await expect(
      prisma.providerUsage.findMany({ where: { operation: PROFILE_OPERATION } }),
    ).resolves.toMatchObject([
      { provider: "treg", productId: product.id, leadId: lead.id, units: 1, costMicros: 4_000 },
    ]);
    await expect(prisma.providerUsage.count({ where: { leadId: null } })).resolves.toBe(0);
    await expectReady(lead);
  });

  it("asks Reddit once for the picture and the bio", async () => {
    const requests = answerReddit();
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL, authorName: "robin" });

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    expect(requests).toHaveLength(1);
    await expect(requests[0]?.json()).resolves.toEqual({
      url: REDDIT_URL,
      formats: { html: true, parse: true },
      parseParams: { type: "prebuilt", parser: "reddit-user", limit: 1 },
      sharedParams: {
        includeSelectors: ["[data-testid=karma-number]", "[data-testid=cake-day]"],
      },
      timeoutOpts: { milliseconds: time.ONE_MINUTE, behavior: "return-partial" },
      maxAgeMs: 0,
    });
    const { person } = await stored(lead);
    expect(person).toMatchObject({
      headline: "Fixes bikes",
      linkedinUrl: null,
      xUrl: null,
      enrichedAt: expect.any(Date),
      contactCheckedAt: null,
    });
    expect(person?.avatarUrl).toMatch(`${env.CDN_URL}/people/${String(person?.id)}/`);
    await expect(prisma.providerUsage.findMany()).resolves.toMatchObject([
      {
        provider: "context_dev",
        operation: "lead.reddit_profile",
        productId: product.id,
        leadId: lead.id,
        units: 1,
        costMicros: 2_000,
      },
    ]);
    await expectReady(lead);
  });

  it("stores the karma and the age of a Reddit account, and keeps them when a later answer lacks them", async () => {
    const known = {
      redditJoinedAt: new Date("2020-02-03T04:05:06.000Z"),
      redditKarma: 1234,
      redditSuspended: false,
    };
    answerReddit({ comment_karma: 1034, created_at: "2020-02-03T04:05:06.000Z", post_karma: 200 });
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });
    await enrich(lead);
    await expect(stored(lead)).resolves.toMatchObject({ person: known });

    await prisma.person.updateMany({ data: { enrichedAt: null } });
    answerReddit({ ...NOTHING_PARSED, bio: "Fixes bikes", is_suspended: true });
    await enrich(lead, { factsOnly: true });

    await expect(stored(lead)).resolves.toMatchObject({
      person: { ...known, headline: "Fixes bikes", redditSuspended: true },
    });
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it("takes the karma and the age from the page when the profile answer lacks them", async () => {
    const requests = answerFetch(SCRAPE_URL, () =>
      redditUser(NOTHING_PARSED, redditPage("4.7k", "2024-03-11T00:00:00.000Z")),
    );
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { redditJoinedAt: new Date("2024-03-11T00:00:00.000Z"), redditKarma: 4700 },
    });
    expect(requests).toHaveLength(1);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it.each<{ account: object; joinedAt: string; karma: string; what: string }>([
    { account: NOTHING_PARSED, joinedAt: "missing", karma: "missing", what: "empty" },
    {
      account: {
        comment_karma: undefined,
        created_at: undefined,
        is_suspended: undefined,
        post_karma: undefined,
        total_karma: undefined,
      },
      joinedAt: "missing",
      karma: "missing",
      what: "left out",
    },
    {
      account: {
        comment_karma: "1.2k",
        created_at: "a while ago",
        is_suspended: "no",
        post_karma: "1",
      },
      joinedAt: "unexpected",
      karma: "unexpected",
      what: "other texts",
    },
    {
      account: {
        comment_karma: {},
        created_at: 1_580_702_706,
        is_suspended: [],
        post_karma: 0.5,
      },
      joinedAt: "unexpected",
      karma: "unexpected",
      what: "other values",
    },
  ])(
    "takes the picture and the bio of a Reddit profile whose account facts are $what, and says so without a name",
    async ({ account, joinedAt, karma }) => {
      answerReddit({ avatar_url: REDDIT_PHOTO, bio: "Fixes bikes", ...account });
      const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });

      await expect(enrich(lead)).resolves.toBe("acknowledged");

      await expect(stored(lead)).resolves.toMatchObject({
        person: {
          avatarUrl: expect.stringContaining(`${env.CDN_URL}/people/`),
          enrichedAt: expect.any(Date),
          headline: "Fixes bikes",
          redditJoinedAt: null,
          redditKarma: null,
        },
      });
      expect(mockReportError).not.toHaveBeenCalled();
      expect(mockReportMessage.mock.calls).toEqual([
        [expect.any(String), "warning", { extra: { joinedAt, karma, leadId: lead.id } }],
      ]);
      expect(JSON.stringify(mockReportMessage.mock.calls)).not.toMatch(/robin/i);
      await expectReady(lead);
    },
  );

  it("takes the picture and the bio of an X lead from the post, at no cost", async () => {
    answerPage("https://t.co/abc123", () =>
      Response.redirect("https://www.sevenhillshq.com/", httpStatus.MOVED_PERMANENTLY),
    );
    const lead = await seedLead("x", {
      authorProfileUrl: X_URL,
      authorName: "Robin",
      authorHeadline: "Building https://t.co/abc123 We build products",
      authorAvatarUrl: X_PHOTO,
    });

    await enrich(lead);

    const { person } = await stored(lead);
    expect(person).toMatchObject({
      name: "Robin",
      headline: "Building sevenhillshq.com We build products",
      xUrl: X_URL,
      linkedinUrl: null,
      enrichedAt: expect.any(Date),
    });
    expect(person?.avatarUrl).toMatch(`${env.CDN_URL}/people/${String(person?.id)}/`);
    await expect(prisma.providerUsage.count()).resolves.toBe(0);
    await expectReady(lead);
  });

  it.each([
    { link: "does not answer", answer: null, reports: 1 },
    { link: "leads nowhere", answer: () => new Response("Hello"), reports: 0 },
    {
      link: "leads to no web page",
      answer: () =>
        new Response(null, {
          status: httpStatus.FOUND,
          headers: { Location: "mailto:robin@orbit.example" },
        }),
      reports: 0,
    },
  ])("leaves a short link out of the bio when it $link", async ({ answer, reports }) => {
    const authorHeadline = "Building https://t.co/abc123 with friends";
    const lead = await seedLead("x", { authorProfileUrl: X_URL, authorHeadline });

    if (answer !== null) {
      answerPage("https://t.co/abc123", answer);
    }

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    expect((await stored(lead)).person?.headline).toBe("Building with friends");
    expect(mockReportError).toHaveBeenCalledTimes(reports);
  });

  it.each([
    { author: "a page elsewhere", signal: { authorProfileUrl: "https://robin.example/me" } },
    { author: "a handle", signal: { authorHandle: "robin" } },
    { author: "a company page", signal: { authorProfileUrl: COMPANY_PAGE } },
    { author: "nobody", signal: {} },
  ])("looks nobody up for a lead with $author", async ({ signal }) => {
    const lead = await seedLead("web", { companyDomain: "orbit.example", ...signal });

    await enrich(lead);

    await expect(prisma.person.count()).resolves.toBe(0);
    await expectReady(lead);
  });

  it.each(networks)(
    "pays $network once for a person in 90 days, for every organization",
    async ({ find, profileUrl, source }) => {
      const requests = find();
      const signal = { authorProfileUrl: profileUrl };
      const first = await seedLead(source, signal);
      const second = await seedLeadOfAnotherProduct(source, signal);

      await enrich(first);
      await enrich(second);

      expect(requests).toHaveLength(1);
      expect((await stored(second)).personId).toBe((await stored(first)).personId);

      await prisma.person.updateMany({ data: { enrichedAt: new Date(Date.now() - NINETY_DAYS) } });
      await prisma.lead.update({ where: { id: second.id }, data: { status: "new" } });
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + time.ONE_DAY);
      await enrich(second);

      expect(requests).toHaveLength(2);
    },
  );

  it.each(networks)(
    "remembers for 90 days that $network knows nobody, and keeps what the post says",
    async ({ miss, profileUrl, source, url }) => {
      const requests = answerFetch(url, miss);
      const signal = {
        authorProfileUrl: profileUrl,
        authorName: "robin.o",
        authorHeadline: "Says hello",
        companyName: "Orbit Labs",
      };
      const first = await seedLead(source, signal);
      const second = await seedLeadOfAnotherProduct(source, signal);

      await enrich(first);
      await enrich(second);

      expect(requests).toHaveLength(1);
      await expect(prisma.person.findMany()).resolves.toMatchObject([
        {
          name: "robin.o",
          headline: "Says hello",
          company: "Orbit Labs",
          avatarUrl: null,
          enrichedAt: expect.any(Date),
        },
      ]);
      expect((await stored(second)).personId).not.toBeNull();
      expect(mockReportError).not.toHaveBeenCalled();
    },
  );

  it.each(
    networks.flatMap((data) => [
      { ...data, answer: "a failure", failure: data.fail, code: data.failCode },
      {
        ...data,
        answer: "something unreadable",
        failure: () => (data.source === "reddit" ? redditAnswer("robin") : linkedInAnswer("robin")),
        code: "invalid_response",
      },
    ]),
  )(
    "never buys $answer from $network again for one person, and reports it",
    async ({ code, failure, profileUrl, source, url }) => {
      const requests = answerFetch(url, failure);
      const signal = { authorProfileUrl: profileUrl, authorName: "robin.o" };
      const lead = await seedLead(source, signal);

      await expect(enrich(lead)).resolves.toBe("acknowledged");
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + time.THIRTY_DAYS);
      await enrich(lead, { factsOnly: true });

      expect(requests).toHaveLength(1);
      await expect(stored(lead)).resolves.toMatchObject({
        person: { name: "robin.o", enrichedAt: expect.any(Date) },
      });
      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: "VendorError", code }),
        { extra: { leadId: lead.id, phase: "profile_lookup" } },
      );
    },
  );

  it.each(networks)(
    "makes no $network call over the month's ceiling of an organization, and at once for another",
    async ({ find, maxCostMicros, monthlyMaxMicros, operation, profileUrl, provider, source }) => {
      const requests = find();
      const costMicros = monthlyMaxMicros - maxCostMicros + 1;
      await prisma.providerUsage.create({
        data: { provider, operation, productId: product.id, units: 1, costMicros },
      });
      const signal = { authorProfileUrl: profileUrl, authorName: "robin.o" };
      const lead = await seedLead(source, signal);

      await enrich(lead);

      expect(requests).toEqual([]);
      await expect(stored(lead)).resolves.toMatchObject({
        person: { name: "robin.o", enrichedAt: null },
      });
      expect(mockReportError).not.toHaveBeenCalled();
      await expectReady(lead);

      await enrich(await seedLeadOfAnotherProduct(source, signal));

      expect(requests).toHaveLength(1);
      expect((await stored(lead)).person?.enrichedAt).toEqual(expect.any(Date));
    },
  );

  it.each(networks)(
    "moves on without a key for $network, and warns once a day",
    async ({ find, key, profileUrl, source }) => {
      env[key] = undefined;
      const requests = find();
      const first = await seedLead(source, { authorProfileUrl: profileUrl });
      const second = await seedLeadOfAnotherProduct(source, { authorProfileUrl: profileUrl });

      await enrich(first);
      await enrich(second);

      expect(requests).toEqual([]);
      expect((await stored(second)).person?.enrichedAt).toBeNull();
      await expectReady(first, second);
      expect(mockReportError).not.toHaveBeenCalled();
      expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
        extra: { missing: [key] },
      });
    },
  );

  it("keeps the email, and what a new answer leaves out", async () => {
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "orbit.example" });
    const known = { ...STORED_ROBIN, companyId, email: "robin@orbit.example" };
    await storePerson(LINKEDIN_URL, known);
    answerLinkedIn({ publicIdentifier: null, location: "Lisbon", profilePicture: "none" });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { ...known, enrichedAt: expect.any(Date) },
    });
  });

  it("keeps the stored company, without a logo, while an answer only names it, and follows a new one", async () => {
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "orbit.example" });
    await storePerson(LINKEDIN_URL, { company: "Orbit, Inc.", companyId });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    const answerJob = async (job: object) => {
      await prisma.person.updateMany({ data: { enrichedAt: null } });
      answerLinkedIn({ ...ROBIN, currentPosition: [{ position: "Founder", ...job }] });
      await enrich(lead, { factsOnly: true });
    };

    await answerJob({ companyName: "Orbit", companyLogo: { url: LOGO } });
    await expect(stored(lead)).resolves.toMatchObject({
      person: { companyId, employer: { logoUrl: null } },
    });

    await answerJob({
      companyName: "Nova",
      companyLinkedinUrl: "https://www.linkedin.com/company/Nova/about",
    });
    await expect(stored(lead)).resolves.toMatchObject({
      person: { company: "Nova", employer: { linkedinUrl: "https://linkedin.com/company/nova" } },
    });
  });

  it("follows a new answer's employer when the stored one has no name", async () => {
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "nova.example" });
    await storePerson(LINKEDIN_URL, { companyId });
    answerLinkedIn(ROBIN);
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { company: "Orbit", employer: { linkedinUrl: COMPANY_PAGE } },
    });
  });

  it("takes the title and the page of the current job from the experience", async () => {
    const job = {
      companyName: "Orbit",
      companyLinkedinUrl: "https://www.linkedin.com/company/orbit/",
      companyUniversalName: "orbit",
    };
    answerLinkedIn({
      ...ROBIN,
      currentPosition: [{ companyName: "Orbit" }],
      experience: [
        { companyName: "Tern", position: "Advisor", endDate: { text: "Present" } },
        { ...job, position: "Operations Director", endDate: { text: "Present" } },
        { ...job, position: "Buyer", endDate: { month: "Dec", year: 2023, text: "Dec 2023" } },
      ],
    });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: {
        company: "Orbit",
        employer: { linkedinUrl: COMPANY_PAGE },
        role: "Operations Director",
      },
    });
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it("knows a current job that only the experience lists, and no job that ended", async () => {
    const ended = { companyName: "Tern", position: "Buyer", endDate: { text: "Dec 2023" } };
    const current = { companyName: "Orbit", position: "Owner", endDate: { text: "Present" } };
    answerLinkedIn({ ...ROBIN, currentPosition: [], experience: [ended, current] });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { company: "Orbit", role: "Owner" },
    });
  });

  it("fills in the job from the headline when the profile lists none", async () => {
    const headline = "Founder of Orbit | Helping studios";
    answerLinkedIn({ ...ROBIN, headline, currentPosition: [] });
    const searches = answerFetch(`${COMPANY_SEARCH}?search=Orbit&page=1`, () =>
      Response.json({ elements: [] }),
    );
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      companyKey: "orbit",
      person: { headline, location: "Lisbon, Portugal" },
      searchKey: "robin orbit\nfounder\norbit",
    });
    expect(searches).toHaveLength(1);
  });

  it.each([
    { lists: ["currentPosition"], jobs: { currentPosition: "Orbit" } },
    { lists: ["experience"], jobs: { experience: [{ company: "Orbit", title: "Owner" }] } },
    {
      lists: ["currentPosition", "experience"],
      jobs: { currentPosition: undefined, experience: null },
    },
  ])("keeps a lead whose $lists cannot be read, and reports it", async ({ jobs, lists }) => {
    answerLinkedIn({ ...ROBIN, currentPosition: [], ...jobs });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { location: "Lisbon, Portugal", name: "Robin Orbit" },
      status: "ready",
    });
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { leadId: lead.id, lists },
    });
  });

  it("names an employer that has no page of its own", async () => {
    const position = { companyName: "Orbit", companyUniversalName: "not a / page" };
    answerLinkedIn({ ...ROBIN, currentPosition: [position] });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);

    await expect(stored(lead)).resolves.toMatchObject({
      person: { company: "Orbit", companyId: null, role: null },
    });
  });

  it("pays once for two leads of one person at the same moment", async () => {
    const send = vi.spyOn(workerEnv.JOBS, "send");
    const signal = { authorName: "Robin O.", authorProfileUrl: LINKEDIN_URL };
    const first = await seedLead("linkedin", signal);
    const second = await seedLeadOfAnotherProduct("linkedin", signal);
    let lookups = 0;
    routeFetch(linkedInProfileCall(), async () => {
      lookups += 1;
      await enrich(second);
      return linkedInAnswer({ ...ROBIN, currentPosition: [] });
    });

    await enrich(first);

    const waiting = { type: "lead.enrich", leadId: second.id };
    expect(send).toHaveBeenCalledWith(waiting, { delaySeconds: 60 });
    expect(sentJobs).toEqual([waiting]);
    await expect(stored(second)).resolves.toMatchObject({ contactKey: "robin o." });

    await enrich(second);

    expect(lookups).toBe(1);
    expect((await stored(second)).person?.name).toBe("Robin Orbit");
  });

  it("does nothing for a lead that is gone or no longer new", async () => {
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "ready" } });

    await expect(enrich(lead)).resolves.toBe("acknowledged");
    await expect(enrich({ id: "gone" })).resolves.toBe("acknowledged");

    expect(sentJobs).toEqual([]);
    await expect(prisma.person.count()).resolves.toBe(0);
  });
});

describe("a person lookup that fails on D1 (integration)", () => {
  it.each(networks)(
    "keeps the person of the post after a refusal by $network, and asks again later",
    async ({ find, operation, profileUrl, source, url }) => {
      answerFetch(url, refusal(httpStatus.PAYMENT_REQUIRED));
      const lead = await seedLead(source, { authorProfileUrl: profileUrl, authorName: "robin.o" });

      await expect(enrich(lead)).resolves.toBe("acknowledged");

      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: "VendorError", status: httpStatus.PAYMENT_REQUIRED }),
        { extra: { leadId: lead.id, phase: "lead_enrich" } },
      );
      await expect(stored(lead)).resolves.toMatchObject({
        person: { name: "robin.o", enrichedAt: null },
      });
      await expect(prisma.providerUsage.findMany({ where: { operation } })).resolves.toMatchObject([
        { costMicros: 0 },
      ]);
      await expectReady(lead);
      await enrich(lead, { factsOnly: true });
      await enrich(lead, { factsOnly: true });

      const requests = find();
      await enrich(lead, { factsOnly: true });

      expect(requests).toHaveLength(1);
      expect((await stored(lead)).person?.enrichedAt).toEqual(expect.any(Date));
    },
  );

  it("keeps a person open while the queue is full, and looks them up later", async () => {
    answerFetch(linkedInProfileCall(), queueIsFull);
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await expect(enrich(lead)).resolves.toEqual({ retryAfterSeconds: expect.any(Number) });
    await expect(enrich(lead, { attempt: 2 })).resolves.toBe("acknowledged");
    expect((await stored(lead)).person).toMatchObject({ enrichedAt: null });

    answerLinkedIn(ROBIN);
    await enrich(lead, { factsOnly: true });
    expect((await stored(lead)).person).toMatchObject(STORED_ROBIN);
  });

  it("asks at most twice a week about a person whose lookup keeps failing at a cost", async () => {
    const requests = answerFetch(SCRAPE_URL, () =>
      redditAnswer({ success: false, error_code: "WEBSITE_ACCESS_ERROR" }),
    );
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });
    await expect(enrich(lead)).resolves.toEqual({ retryAfterSeconds: expect.any(Number) });
    await expect(enrich(lead, { attempt: 2 })).resolves.toBe("acknowledged");

    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + time.ONE_DAY);
    await expect(enrich(lead, { factsOnly: true })).resolves.toBe("acknowledged");
    expect(requests).toHaveLength(2);

    clock.mockReturnValue(now + time.ONE_WEEK);
    await enrich(lead, { factsOnly: true });
    expect(requests).toHaveLength(3);
  });

  it.each(networks)(
    "counts the full price of a $network call whose answer never came",
    async ({ maxCostMicros, operation, profileUrl, source, url }) => {
      routeFetch(url, async () => {
        throw new TypeError("connection lost");
      });

      await enrich(await seedLead(source, { authorProfileUrl: profileUrl }));

      await expect(prisma.providerUsage.findMany({ where: { operation } })).resolves.toMatchObject([
        { costMicros: maxCostMicros },
      ]);
    },
  );

  it("tries again once after an outage, then moves on", async () => {
    const requests = answerFetch(
      SCRAPE_URL,
      () =>
        new Response(null, {
          status: httpStatus.SERVICE_UNAVAILABLE,
          headers: { "Retry-After": "90" },
        }),
    );
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });

    await expect(enrich(lead)).resolves.toEqual({ retryAfterSeconds: 90 });
    expect(sentJobs).toEqual([]);

    await expect(enrich(lead, { attempt: 2 })).resolves.toBe("acknowledged");

    expect(requests).toHaveLength(2);
    await expectReady(lead);
  });

  it.each([
    { code: "WEBSITE_ACCESS_ERROR", outcome: { retryAfterSeconds: expect.any(Number) } },
    { code: "INPUT_VALIDATION_ERROR", outcome: "acknowledged" },
    { code: null, outcome: "acknowledged" },
  ])("settles a Reddit profile that could not be read: $code", async ({ code, outcome }) => {
    answerFetch(SCRAPE_URL, () => redditAnswer({ success: false, error_code: code }));

    await expect(
      enrich(await seedLead("reddit", { authorProfileUrl: REDDIT_URL })),
    ).resolves.toEqual(outcome);
  });

  it("runs again when the person could not be stored, without paying twice", async () => {
    const requests = answerLinkedIn({ ...ROBIN, currentPosition: [] });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    vi.spyOn(repositories.person, "upsert").mockRejectedValueOnce(new Error("D1 is down"));

    await expect(enrich(lead)).resolves.toEqual({ retryAfterSeconds: 30 });
    expect(sentJobs).toEqual([]);

    await expect(enrich(lead, { attempt: 2 })).resolves.toBe("acknowledged");

    const keys = requests.map(({ headers }) => headers.get("Idempotency-Key"));
    expect(keys).toEqual([expect.any(String), keys[0]]);
    await expect(
      prisma.providerUsage.count({ where: { operation: PROFILE_OPERATION } }),
    ).resolves.toBe(1);
    expect((await stored(lead)).person?.name).toBe("Robin Orbit");
  });
});

describe("filling in the facts of a lead found before on D1 (integration)", () => {
  it.each(["ready", "contacted", "won"] as const)(
    "adds what is missing to a %s lead without a change of status, a draft or a new email",
    async (status) => {
      await storePerson(LINKEDIN_URL, { name: "Robin", email: "robin@orbit.example" });
      const requests = answerLinkedIn(ROBIN);
      const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
      await prisma.lead.update({ where: { id: lead.id }, data: { status } });

      await enrich(lead, { factsOnly: true });

      expect(requests).toHaveLength(1);
      await expect(stored(lead)).resolves.toMatchObject({
        status,
        statusChangedAt: lead.statusChangedAt,
        person: { ...STORED_ROBIN, email: "robin@orbit.example" },
      });
      expect(sentJobs).toEqual([]);
    },
  );

  it.each(["rejected", "hidden"] as const)("leaves a %s lead alone", async (status) => {
    const requests = answerLinkedIn(ROBIN);
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    await prisma.lead.update({ where: { id: lead.id }, data: { status } });

    await enrich(lead, { factsOnly: true });

    expect(requests).toEqual([]);
    expect(sentJobs).toEqual([]);
  });

  it("does nothing for a lead without a personal profile", async () => {
    const lead = await seedLead("web", { companyDomain: "orbit.example" });

    await expect(enrich(lead, { factsOnly: true })).resolves.toBe("acknowledged");

    expect(sentJobs).toEqual([]);
    expect((await stored(lead)).personId).toBeNull();
  });

  it("deletes the lead of a person removed meanwhile, without a lookup", async () => {
    const requests = answerLinkedIn(ROBIN);
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));

    await enrich(lead, { factsOnly: true });

    expect(requests).toEqual([]);
    await expect(prisma.lead.count()).resolves.toBe(0);
  });
});

describe("the picture of a lead on D1 (integration)", () => {
  async function pictureOf(picture: Partial<NewSignal>) {
    const lead = await seedLead("x", { authorProfileUrl: X_URL, ...picture });
    const outcome = await enrich(lead);
    const { person } = await stored(lead);

    return { avatarUrl: person?.avatarUrl, lead, outcome, personId: person?.id };
  }

  it("is stored in the folder of the person, under a new name each time", async () => {
    const put = vi.spyOn(storageService, "putPublicObject");

    const { avatarUrl, personId } = await pictureOf({ authorAvatarUrl: X_PHOTO });

    const key = String(avatarUrl).replace(`${env.CDN_URL}/`, "");
    expect(put).toHaveBeenCalledExactlyOnceWith(key, expect.any(Uint8Array), "image/jpeg");
    expect(key).toMatch(`people/${String(personId)}/`);
  });

  it("is stored small when a Reddit profile has one over 1 MB", async () => {
    const put = vi.spyOn(storageService, "putPublicObject");
    answerPage(REDDIT_PHOTO, () => new Response(imageBytes("image/png", 1024 * 1024 + 1)));
    answerReddit();
    const lead = await seedLead("reddit", { authorProfileUrl: REDDIT_URL });

    await enrich(lead);

    expect(put).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\.webp$/),
      SHRUNK_IMAGE,
      "image/webp",
    );
    expect((await stored(lead)).person?.avatarUrl).toMatch(/\.webp$/);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it.each([
    { picture: "on a private host", url: "https://127.0.0.1/robin.jpg", answer: null },
    {
      picture: "over 3 MB",
      url: "https://pbs.twimg.com/large.jpg",
      answer: () => new Response(imageBytes("image/jpeg", 3 * 1024 * 1024 + 1)),
    },
    {
      picture: "that is no image",
      url: "https://pbs.twimg.com/page",
      answer: () => new Response("<html>", { headers: { "Content-Type": "text/html" } }),
    },
    {
      picture: "that is an SVG",
      url: "https://pbs.twimg.com/robin.svg",
      answer: () => new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }),
    },
    {
      picture: "that is gone",
      url: "https://pbs.twimg.com/gone.jpg",
      answer: refusal(httpStatus.NOT_FOUND),
    },
  ])("is left out when it is one $picture, and the lead goes on", async ({ answer, url }) => {
    const put = vi.spyOn(storageService, "putPublicObject");
    const requests = answer === null ? [] : answerPage(url, answer);

    const { avatarUrl, lead, outcome, personId } = await pictureOf({ authorAvatarUrl: url });

    expect({ avatarUrl, outcome }).toEqual({ avatarUrl: null, outcome: "acknowledged" });
    expect(put).not.toHaveBeenCalled();
    expect(requests).toHaveLength(answer === null ? 0 : 1);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A picture was not copied",
      "warning",
      { extra: { personId, reason: expect.any(String) } },
    );
    await expectReady(lead);
  });

  it("is not looked for when it is the network's default picture", async () => {
    const { avatarUrl } = await pictureOf({
      authorAvatarUrl: "https://abs.twimg.com/sticky/default_profile_images/default_200x200.png",
    });

    expect(avatarUrl).toBeNull();
    expect(mockReportMessage).not.toHaveBeenCalled();
    expect(mockReportError).not.toHaveBeenCalled();
  });

  const failures = [
    {
      failure: "the host does not answer",
      fail: (times: number) => {
        const requests = answerPage(X_PHOTO, () => {
          if (requests.length <= times) {
            throw new TypeError("socket hang up");
          }

          return new Response(imageBytes("image/jpeg"));
        });
      },
      deleted: 0,
    },
    {
      failure: "storage does not take it",
      fail: (times: number) => {
        const put = vi.spyOn(storageService, "putPublicObject");

        for (let failed = 0; failed < times; failed += 1) {
          put.mockRejectedValueOnce(new Error("R2 is down"));
        }
      },
      deleted: 1,
    },
    {
      failure: "its address cannot be stored",
      fail: (times: number) => {
        const replace = vi.spyOn(repositories.person, "replaceAvatar");

        for (let failed = 0; failed < times; failed += 1) {
          replace.mockRejectedValueOnce(new Error("D1 is down"));
        }
      },
      deleted: 1,
    },
  ];

  it.each(failures)("is copied in a second try when $failure once", async ({ deleted, fail }) => {
    const remove = vi.spyOn(storageService, "deletePublicObject");
    fail(1);

    const { avatarUrl, personId } = await pictureOf({ authorAvatarUrl: X_PHOTO });

    expect(avatarUrl).toMatch(`${env.CDN_URL}/people/${String(personId)}/`);
    expect(remove).toHaveBeenCalledTimes(deleted);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each(failures)(
    "is reported once and left out when $failure twice",
    async ({ deleted, fail }) => {
      const remove = vi.spyOn(storageService, "deletePublicObject");
      fail(2);

      const { avatarUrl, lead, outcome, personId } = await pictureOf({ authorAvatarUrl: X_PHOTO });

      expect({ avatarUrl, outcome }).toEqual({ avatarUrl: null, outcome: "acknowledged" });
      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        extra: { personId, phase: "copy_picture" },
      });
      expect(remove).toHaveBeenCalledTimes(2 * deleted);
      await expectReady(lead);
    },
  );

  it("replaces the one before, whose file is deleted", async () => {
    const remove = vi.spyOn(storageService, "deletePublicObject");
    const first = await pictureOf({ authorAvatarUrl: X_PHOTO });
    expect(remove).not.toHaveBeenCalled();
    await prisma.person.updateMany({ data: { enrichedAt: null } });

    await enrich(first.lead, { factsOnly: true });

    const { person } = await stored(first.lead);
    expect(person?.avatarUrl).toMatch(`${env.CDN_URL}/people/${String(person?.id)}/`);
    expect(person?.avatarUrl).not.toBe(first.avatarUrl);
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      String(first.avatarUrl).replace(`${env.CDN_URL}/`, ""),
    );
  });

  it("is copied once while the person cannot be looked up", async () => {
    env.TREG_TOKEN = undefined;
    const put = vi.spyOn(storageService, "putPublicObject");
    const lead = await seedLead("linkedin", {
      authorProfileUrl: LINKEDIN_URL,
      authorAvatarUrl: PHOTO,
    });
    await enrich(lead);
    const { person } = await stored(lead);
    expect(person?.avatarUrl).toEqual(expect.any(String));

    await enrich(lead, { factsOnly: true });

    expect(put).toHaveBeenCalledOnce();
    expect((await stored(lead)).person?.avatarUrl).toBe(person?.avatarUrl);
  });

  it("is deleted again when the person is removed while it is copied", async () => {
    const put = vi.spyOn(storageService, "putPublicObject");
    const remove = vi.spyOn(storageService, "deletePublicObject");
    const lead = await seedLead("x", { authorProfileUrl: X_URL, authorAvatarUrl: X_PHOTO });
    put.mockImplementationOnce(async () => {
      await removePerson(X_URL);
    });

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    expect(remove).toHaveBeenCalledExactlyOnceWith(put.mock.calls[0]?.[0]);
    await expect(prisma.person.count()).resolves.toBe(0);
  });

  it("of a company is stored once", async () => {
    const put = vi.spyOn(storageService, "putPublicObject");
    answerLinkedIn({ ...ROBIN, photo: null, profilePicture: { url: null } });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });

    await enrich(lead);
    await prisma.person.updateMany({ data: { enrichedAt: null } });
    await enrich(lead, { factsOnly: true });

    expect(put).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^companies\//),
      expect.any(Uint8Array),
      "image/jpeg",
    );
  });
});

describe("enriching the lead of a removed person on D1 (integration)", () => {
  async function expectNothingLeft(): Promise<void> {
    await expect(prisma.lead.count()).resolves.toBe(0);
    await expect(prisma.person.count()).resolves.toBe(0);
    expect(sentJobs).toEqual([]);
  }

  it.each([
    { known: "the profile in its key", signal: { authorProfileUrl: LINKEDIN_URL } },
    { known: "a linked person", signal: { companyDomain: "orbit.example" }, linked: true },
  ])("looks up nobody and deletes the lead, known by $known", async ({ linked, signal }) => {
    const requests = answerLinkedIn(ROBIN);
    const lead = await seedLead("linkedin", signal);

    if (linked) {
      const { id } = await prisma.person.create({ data: { profileUrl: LINKEDIN_URL } });
      await prisma.lead.update({ where: { id: lead.id }, data: { personId: id } });
    }

    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));

    await enrich(lead);

    expect(requests).toEqual([]);
    await expectNothingLeft();
  });

  it.each([
    { result: "an answer", answer: () => linkedInAnswer(ROBIN) },
    { result: "a refusal", answer: refusal(httpStatus.PAYMENT_REQUIRED) },
  ])("leaves nothing of a person removed while the vendor gives $result", async ({ answer }) => {
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    routeFetch(linkedInProfileCall(), async () => {
      await removePerson(LINKEDIN_URL);
      return answer();
    });

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    await expectNothingLeft();
  });

  it("stores nothing of a person when only the handle the vendor returns is on the list", async () => {
    answerLinkedIn(ROBIN, MEMBER_URL);
    const put = vi.spyOn(storageService, "putPublicObject");
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
    const lead = await seedLead("linkedin", { authorProfileUrl: MEMBER_URL });

    await expect(enrich(lead)).resolves.toBe("acknowledged");

    await expectNothingLeft();
    expect(put).not.toHaveBeenCalled();
    const hash = profileHash(MEMBER_URL);
    await expect(repositories.removedPerson.findExisting([hash])).resolves.toEqual(new Set([hash]));
  });

  it("leaves nothing of a person removed while linking them fails", async () => {
    answerLinkedIn({ ...ROBIN, currentPosition: [] });
    const lead = await seedLead("linkedin", { authorProfileUrl: LINKEDIN_URL });
    vi.spyOn(repositories.lead, "updateIfContactUnchanged").mockImplementationOnce(async () => {
      await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
      throw new Error("database unavailable");
    });

    await expect(enrich(lead)).resolves.toEqual({ retryAfterSeconds: 30 });

    await expectNothingLeft();
  });
});
