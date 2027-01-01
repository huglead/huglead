import {
  type LeadStatus,
  type LeadWithContext,
  observeD1Queries,
  type Prisma,
  prisma,
  RejectionCode,
  repositories,
} from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";
import { engineConstants } from "../../src/engine/constants.js";
import { createLeads } from "../../src/engine/grading/create-leads.js";
import type { EngineMessage } from "../../src/engine/messages.js";
import { undoOutcome } from "../../src/engine/outcomes.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { bringBackLeads } from "../../src/engine/targeting/hidden-leads.js";
import { settleWaitingChanges, startWaiting } from "../../src/engine/targeting/settle-targeting.js";
import { getProductTool } from "../../src/engine/tools/get-product.tool.js";
import { env } from "../../src/env.js";
import { claimOnce } from "../../src/lib/claims.js";
import { addCampaign, changeProduct } from "../helpers/campaign-product.js";
import { failNextSend, jobDelays, sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, storedLead, written } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import {
  newSignal,
  phraseQuery,
  resetEngine,
  seedReadySubscriber,
  type Subscriber,
} from "../helpers/engine-source.js";
import {
  answerFetch,
  installFetchRoutes,
  routeAddress,
  routeFetch,
} from "../helpers/fetch-routes.js";
import { COMPANY_URL } from "../helpers/person-lookups.js";
import { toolCaller } from "../helpers/tool-caller.js";

const PROFILE_URL = "https://reddit.com/user/robin";
const LONG_POST =
  "Is there any tool that reminds late payers so nobody at a small studio has to chase them by hand each month?";
const PROPERTY_TIMEOUT_MS = 120_000;
const RECRUITER = "Recruiter for startups";

const RIVAL = { name: "Rival", domain: "rival.example", linkedinUrl: null, logoUrl: null };
const WatchingSchema = z.object({ watching: z.object({ competitors: z.array(z.unknown()) }) });

const COMPANY_SEARCH_ADDRESS = "https://treg.to/call/harvestapi.linkedin.company.search";
const employerDomains = ["acme.example", "globex.example", "newco.example"] as const;
const AskedSchema = z.object({ domain: z.enum(employerDomains) });

const country = fc.constantFrom("France", "Germany");

interface PostSeed {
  author?: string;
  memberUrl?: string;
  queryId?: string;
  signal?: Partial<Prisma.SignalUncheckedCreateInput>;
  text?: string;
}

type LeadClient = NonNullable<Parameters<typeof repositories.lead.upsertForPerson>[1]>;

type Step = <Input extends unknown[], Output>(
  run: (...input: Input) => Promise<Output>,
) => (...input: Input) => Promise<Output>;

let first: Subscriber;
let second: Subscriber;

async function target(campaign: Subscriber, targetLocations: string[]): Promise<void> {
  await prisma.campaign.update({ where: { id: campaign.campaignId }, data: { targetLocations } });
}

async function exclude({ campaignId }: Subscriber, exclusion: string): Promise<void> {
  await prisma.campaign.update({ where: { id: campaignId }, data: { exclusions: [exclusion] } });
}

async function seedPost({
  author = PROFILE_URL,
  memberUrl,
  signal,
  text,
}: PostSeed = {}): Promise<string> {
  const { id } = await prisma.signal.create({
    data: {
      ...newSignal(randomUUID(), { authorMemberUrl: memberUrl, authorProfileUrl: author }),
      source: author.includes("linkedin") ? "linkedin" : "reddit",
      ...(text === undefined ? {} : { text }),
      ...signal,
    },
  });

  return id;
}

async function grade(
  { campaignId, id: productId, organizationId }: Subscriber,
  signalId: string,
  score: number,
  data: Partial<Prisma.SignalGradeUncheckedCreateInput> = {},
): Promise<void> {
  await prisma.signalGrade.create({
    data: {
      campaignId,
      fit: 80,
      gradedAt: new Date(),
      intent: 90,
      organizationId,
      productId,
      score,
      signalId,
      ...data,
    },
  });
}

async function makeLeads({ campaignId, id: productId }: Subscriber, signalIds: readonly string[]) {
  await createLeads({ campaignId, now: new Date(), productId, signalIds });
}

async function find(
  campaign: Subscriber,
  score: number,
  { queryId, ...post }: PostSeed = {},
): Promise<string> {
  const signalId = await seedPost(post);
  await grade(campaign, signalId, score, { queryId });
  await makeLeads(campaign, [signalId]);

  return signalId;
}

async function onlyLead(): Promise<LeadWithContext> {
  const [lead, ...more] = await prisma.lead.findMany({ select: { id: true } });
  assert.ok(lead !== undefined && more.length === 0);

  return storedLead(lead.id);
}

async function runJobs(): Promise<unknown[]> {
  return deliverJobs(sentJobs.splice(0));
}

async function lookUp({ id: leadId }: Pick<LeadWithContext, "id">): Promise<unknown> {
  const [outcome] = await deliverJobs([{ type: "lead.enrich", leadId }]);
  return outcome;
}

async function seedRobin(
  company: Partial<Prisma.CompanyUncheckedCreateInput> = {},
  person: Partial<Prisma.PersonUncheckedCreateInput> = {},
): Promise<void> {
  const { id: companyId } = await prisma.company.create({
    data: {
      country: "DE",
      domain: `${randomUUID()}.example`,
      enrichedAt: new Date(),
      name: "Orbit",
      ...company,
    },
  });
  await prisma.person.create({
    data: {
      avatarUrl: "https://cdn.huglead.com/people/robin.jpg",
      company: "Orbit",
      companyId,
      foundCompanyId: companyId,
      enrichedAt: new Date(),
      profileUrl: PROFILE_URL,
      ...person,
    },
  });
}

function joining(name: string, domain: string): PostSeed {
  const postedAt = new Date();
  return { signal: { companyDomain: domain, companyName: name, kind: "job_change", postedAt } };
}

async function joinedCompany(name: string, domain: string): Promise<PostSeed> {
  await prisma.company.create({ data: { country: "FR", domain, enrichedAt: new Date(), name } });
  return joining(name, domain);
}

function companyIn(country: string, domain: string): Response {
  const [name] = domain.split(".");
  return Response.json({ output: { country, domain, name }, raw: {} });
}

function newcoIn(country: string): Response {
  return companyIn(country, "newco.example");
}

async function spendLookupBudget(): Promise<void> {
  await prisma.providerUsage.create({
    data: {
      costMicros: engineConstants.companyLookup.monthlyMaxMicros,
      operation: "treg.companies.enrich",
      productId: first.id,
      provider: "treg",
      units: 1,
    },
  });
}

function leadClient({ read, write }: Record<"read" | "write", Step>): LeadClient {
  return {
    $executeRaw: write(async (query: Prisma.Sql) => prisma.$executeRaw(query)),
    $queryRaw: prisma.$queryRaw,
    lead: {
      ...prisma.lead,
      findUnique: read(async (args: Prisma.LeadFindUniqueArgs) => prisma.lead.findUnique(args)),
      updateMany: write(async (args: Prisma.LeadUpdateManyArgs) => prisma.lead.updateMany(args)),
    },
  };
}

async function searchOf(campaign: Subscriber, phrase: string): Promise<string> {
  const { query } = await subscribeProduct(phraseQuery(campaign, phrase), new Date());
  return query.id;
}

async function leadCounts(): Promise<Record<string, number>> {
  const searches = await prisma.productQuery.findMany();
  return Object.fromEntries(searches.map(({ leadCount, queryId }) => [queryId, leadCount]));
}

async function setStatus(leadId: string, status: LeadStatus): Promise<void> {
  await prisma.lead.update({ where: { id: leadId }, data: { status } });
}

beforeEach(async () => {
  installFetchRoutes();
  await resetEngine();
  await prisma.company.deleteMany();
  first = await seedReadySubscriber("campaigns");
  second = await addCampaign(first);
  await target(first, ["Germany"]);
  await target(second, ["France"]);
});

afterEach(() => {
  env.TREG_TOKEN = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("a person whom two campaigns find on D1 (integration)", () => {
  it("becomes one lead, in the campaign with the higher score, and counts for both searches", async () => {
    const queries = [await searchOf(first, "late invoices"), await searchOf(second, "no-shows")];
    sentJobs.length = 0;
    await seedRobin({ country: "FR" });

    await find(first, 80, { queryId: queries[0] });
    const topSignalId = await find(second, 90, { queryId: queries[1] });
    await find(first, 85);

    const lead = await onlyLead();
    const { campaignId } = second;
    expect(lead).toMatchObject({ campaignId, status: "new", topScore: 90, topSignalId });
    await expect(prisma.signalGrade.count({ where: { leadId: lead.id } })).resolves.toBe(3);
    await expect(repositories.leadEvent.listByLeadId(lead.id)).resolves.toHaveLength(1);

    await runJobs();

    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 90 });
    expect(await leadCounts()).toEqual({ [String(queries[0])]: 1, [String(queries[1])]: 1 });
  });

  it("counts for the search of the campaign it goes to, however early that one graded the person", async () => {
    const queries = [await searchOf(first, "late invoices"), await searchOf(second, "no-shows")];
    await seedRobin({ country: "FR" });
    const graded = await seedPost();
    await grade(second, graded, 80, { queryId: queries[1] });
    await find(first, 90, { queryId: queries[0] });
    await makeLeads(second, [graded]);
    const lead = await onlyLead();
    const { campaignId } = second;
    vi.spyOn(repositories.productQuery, "recordGrades").mockRejectedValueOnce(
      new Error("Database is down"),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(lookUp(lead)).resolves.toMatchObject({ retryAfterSeconds: expect.any(Number) });
    await Promise.all([lookUp(lead), lookUp(lead)]);

    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready" });
    expect(await leadCounts()).toEqual({ [String(queries[0])]: 1, [String(queries[1])]: 1 });
    await expect(
      prisma.productQuery.count({ where: { campaignId, lastLeadAt: { not: null } } }),
    ).resolves.toBe(1);
  });

  it.each(["ready", "contacted", "rejected"] as const)(
    "stays a %s lead of its campaign, with its score and post",
    async (status) => {
      const topSignalId = await find(first, 80);
      const { id } = await onlyLead();
      await setStatus(id, status);
      sentJobs.length = 0;

      await find(second, 95);

      const kept = { campaignId: first.campaignId, id, status, topScore: 80, topSignalId };
      await expect(onlyLead()).resolves.toMatchObject(kept);
      await expect(prisma.signalGrade.count({ where: { leadId: id } })).resolves.toBe(2);
      expect(sentJobs).toEqual([]);
    },
  );

  it("is looked up again when the lead was hidden, and shown when they fit", async () => {
    await seedRobin({ country: "FR" });
    await find(first, 90);
    await runJobs();
    const { id } = await onlyLead();
    await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });

    const topSignalId = await find(second, 72);

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: id }]);
    await runJobs();
    await expect(onlyLead()).resolves.toMatchObject({
      campaignId: second.campaignId,
      id,
      status: "ready",
      topScore: 72,
      topSignalId,
    });
  });

  it("is recognized when the post they share is under another of their profiles", async () => {
    const author = "https://linkedin.com/in/robin-orbit";
    const memberUrl = "https://linkedin.com/in/ACoAAExampleRobin";
    await find(first, 80, { author, memberUrl });
    const post = await seedPost({ author: memberUrl, text: LONG_POST });
    await grade(first, post, 75);
    await makeLeads(first, [post]);
    const { id } = await onlyLead();
    await setStatus(id, "hidden");
    sentJobs.length = 0;

    await grade(second, post, 71);
    await makeLeads(second, [post]);

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, id, status: "new" });
    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: id }]);
  });

  it("is not found by a copy of their post that somebody else shared", async () => {
    await seedRobin({ country: "FR" });
    const topSignalId = await find(first, 80, { text: LONG_POST });
    await runJobs();

    await find(second, 95, { author: "https://reddit.com/user/sam", text: LONG_POST });
    await bringBackLeads({ campaignId: second.campaignId, productId: second.id });
    await runJobs();

    await expect(onlyLead()).resolves.toMatchObject({
      campaignId: first.campaignId,
      status: "hidden",
      topScore: 80,
      topSignalId,
    });
  });
});

describe("the campaign of a lead once its details are known on D1 (integration)", () => {
  it.each<{
    chosen: "first" | "second";
    scores: [number, number];
    status: LeadStatus;
    targets: [string, string];
    what: string;
  }>([
    {
      what: "that scores best, when they fit it",
      scores: [80, 90],
      targets: ["Germany", "Germany"],
      chosen: "second",
      status: "ready",
    },
    {
      what: "that has the lead, when both score the same",
      scores: [85, 85],
      targets: ["Germany", "Germany"],
      chosen: "first",
      status: "ready",
    },
    {
      what: "they fit, when they do not fit the best one, which found them last",
      scores: [80, 90],
      targets: ["Germany", "France"],
      chosen: "first",
      status: "ready",
    },
    {
      what: "they fit, when they do not fit the best one, which found them first",
      scores: [90, 80],
      targets: ["France", "Germany"],
      chosen: "second",
      status: "ready",
    },
    {
      what: "that scores best and is hidden there, when they fit none",
      scores: [80, 90],
      targets: ["France", "France"],
      chosen: "second",
      status: "hidden",
    },
  ])("is the one $what", async ({ chosen, scores, status, targets }) => {
    const queries = [await searchOf(first, "late invoices"), await searchOf(second, "no-shows")];
    sentJobs.length = 0;
    await seedRobin({ country: "DE" });
    await target(first, [targets[0]]);
    await target(second, [targets[1]]);
    const signalIds = {
      first: await find(first, scores[0], { queryId: queries[0] }),
      second: await find(second, scores[1], { queryId: queries[1] }),
    };

    await runJobs();

    const lead = await onlyLead();
    expect(lead).toMatchObject({
      campaignId: chosen === "first" ? first.campaignId : second.campaignId,
      status,
      topScore: scores[chosen === "first" ? 0 : 1],
      topSignalId: signalIds[chosen],
    });
    const isFoundBySecond = chosen === "second" || scores[1] > scores[0];
    expect(await leadCounts()).toEqual({
      [String(queries[0])]: 1,
      [String(queries[1])]: isFoundBySecond ? 1 : 0,
    });
    expect((await repositories.leadEvent.listByLeadId(lead.id)).map(({ type }) => type)).toEqual(
      status === "ready" ? ["created", "ready"] : ["created"],
    );
  });

  it.each([
    { chosen: "first", excluded: ["agency", "recruiter"], status: "ready", who: "the best one" },
    { chosen: "second", excluded: ["recruiter", "recruiter"], status: "hidden", who: "both" },
  ] as const)(
    "is the $chosen one, where the lead is $status, when $who excludes a word in the bio",
    async ({ chosen, excluded, status }) => {
      await seedRobin({}, { headline: RECRUITER });
      await target(second, ["Germany"]);
      await exclude(first, excluded[0]);
      await exclude(second, excluded[1]);
      await find(first, 80);
      await find(second, 90);

      await runJobs();

      const { campaignId } = chosen === "first" ? first : second;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
    },
  );

  it.each([
    { excluding: "it", status: "hidden" },
    { excluding: "only the other one", status: "ready" },
  ] as const)(
    "decides alone about a ready lead whose bio is read later: $status when $excluding excludes it",
    async ({ excluding, status }) => {
      await seedRobin({}, { headline: RECRUITER });
      await exclude(excluding === "it" ? first : second, "recruiter");
      await find(first, 90);
      await find(second, 80);
      const { id: leadId } = await onlyLead();
      await setStatus(leadId, "ready");

      await deliverJobs([{ type: "lead.enrich", leadId, factsOnly: true }]);

      await expect(onlyLead()).resolves.toMatchObject({ campaignId: first.campaignId, status });
    },
  );

  it("is none for somebody who works at the company itself", async () => {
    await seedRobin({ domain: "campaigns.example" });
    await target(first, []);
    await target(second, []);
    await find(first, 80);
    await find(second, 90);

    await runJobs();

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "hidden" });
  });

  it("is none for somebody who just joined the company itself, as only one campaign's post says", async () => {
    await seedRobin();
    await target(first, []);
    await target(second, []);
    await find(first, 90, await joinedCompany("campaigns", "campaigns.example"));
    await find(second, 80);

    await runJobs();

    const { campaignId } = first;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "hidden" });
  });

  it.each([
    { fits: "neither", status: "hidden", wanted: "France" },
    { fits: "the other one", status: "ready", wanted: "Spain" },
  ] as const)(
    "is checked with the employer that its own post shows, when $fits fits",
    async ({ status, wanted }) => {
      await seedRobin({ country: "ES" });
      await target(second, [wanted]);
      await find(first, 90, await joinedCompany("Newco", "newco.example"));
      await find(second, 80);

      await runJobs();

      const { campaignId } = status === "ready" ? second : first;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
    },
  );

  it("goes by what each campaign learned from its own rejected leads", async () => {
    await seedRobin({}, { role: "Consultant" });
    await target(second, ["Germany"]);
    const lead = { rejectionCode: RejectionCode.wrong_role, status: "rejected" } as const;
    const rejected: LeadSeed = { lead, person: { role: "Consultant" } };
    await seedLead(first, rejected);
    await seedLead(first, rejected);
    await find(first, 86);
    await find(second, 82);
    const { id } = await prisma.lead.findFirstOrThrow({ where: { personKey: PROFILE_URL } });

    await runJobs();

    const { campaignId } = second;
    await expect(storedLead(id)).resolves.toMatchObject({
      campaignId,
      status: "ready",
      topScore: 82,
    });
    const grades = await repositories.signalGrade.listByLeadIds([id]);
    expect(grades.map((stored) => [stored.campaignId, stored.score])).toEqual([
      [campaignId, 82],
      [first.campaignId, 78],
    ]);
  });

  describe("that has several posts in it", () => {
    async function rejectConsultants(): Promise<void> {
      const lead = { rejectionCode: RejectionCode.wrong_role, status: "rejected" } as const;
      const rejected: LeadSeed = { lead, person: { role: "Consultant" } };
      await seedLead(first, rejected);
      await seedLead(first, rejected);
    }

    async function findWithLessFit(score: number, post?: PostSeed): Promise<string> {
      const topSignalId = await seedPost(post);
      await grade(first, topSignalId, score, { fit: 60 });
      await makeLeads(first, [topSignalId]);

      return topSignalId;
    }

    async function robin(): Promise<LeadWithContext> {
      const { id } = await prisma.lead.findFirstOrThrow({ where: { personKey: PROFILE_URL } });
      return storedLead(id);
    }

    it("shows the best one once what the campaign learned is counted in, with its score", async () => {
      await seedRobin({}, { role: "Consultant" });
      await rejectConsultants();
      const foundFirst = await findWithLessFit(88);
      const topSignalId = await find(first, 86);
      await expect(robin()).resolves.toMatchObject({ topScore: 88, topSignalId: foundFirst });

      await runJobs();

      await expect(robin()).resolves.toMatchObject({ status: "ready", topScore: 78, topSignalId });
    });

    it("never shows a copy that somebody else shared, however it scores", async () => {
      await seedRobin({}, { role: "Consultant" });
      await rejectConsultants();
      const topSignalId = await findWithLessFit(88, { text: LONG_POST });
      await find(first, 86, { author: "https://reddit.com/user/sam", text: LONG_POST });

      await runJobs();

      await expect(robin()).resolves.toMatchObject({ status: "ready", topScore: 70, topSignalId });
    });

    it("shows the one that is best again after a rejection is undone", async () => {
      await seedRobin();
      const foundFirst = await findWithLessFit(78);
      const topSignalId = await seedPost();
      await grade(first, topSignalId, 72, { filterReason: "like_rejected" });
      await makeLeads(first, [topSignalId]);
      const { id: leadId } = await robin();
      const waiting = sentJobs.splice(0);

      await deliverJobs([{ type: "rejection.changed", leadId }]);
      await expect(robin()).resolves.toMatchObject({ topScore: 86, topSignalId: foundFirst });
      await deliverJobs(waiting);

      await expect(robin()).resolves.toMatchObject({ status: "ready", topScore: 86, topSignalId });
    });
  });

  it("waits for a company that only another campaign has to know", async () => {
    await seedRobin({ enrichedAt: null });
    const company = await prisma.company.findFirstOrThrow();
    await claimOnce(`engine:company:${company.id}`, time.ONE_DAY);
    env.TREG_TOKEN = "treg-test-token";
    await target(first, []);
    await find(first, 90);
    await find(second, 80);
    sentJobs.length = 0;
    const lead = await onlyLead();

    await lookUp(lead);

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: lead.id, companyWaits: 1 }]);
    await expect(onlyLead()).resolves.toMatchObject({ status: "new" });
  });

  it("is looked for again when another campaign that graded them starts to look for them", async () => {
    await seedRobin({ country: "DE" });
    await target(first, ["France"]);
    await find(first, 90);
    await find(second, 80);
    await runJobs();
    await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
    const { campaignId, id: productId } = second;
    await target(second, ["Germany"]);

    await bringBackLeads({ campaignId, productId });
    await runJobs();

    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 80 });
  });

  it("is looked for again by the employer that the post of the changed campaign shows", async () => {
    await seedRobin({ country: "ES" });
    await find(first, 90, await joinedCompany("Newco", "newco.example"));
    await find(second, 80);
    await runJobs();
    await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
    const { campaignId, id: productId } = second;
    await target(second, ["Spain"]);

    await bringBackLeads({ campaignId, productId });
    await runJobs();

    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 80 });
  });
});

describe("a lead at a company that one of two campaigns excludes on D1 (integration)", () => {
  const DRAFT = { direct: written("Hi Robin, about the first campaign") };

  async function expectNoDraft(): Promise<void> {
    const { channel, channelReason, draftFailedAt, draftRequestedAt, messages } = await onlyLead();
    expect({ channel, channelReason, draftFailedAt, draftRequestedAt, messages }).toEqual({
      channel: null,
      channelReason: null,
      draftFailedAt: null,
      draftRequestedAt: null,
      messages: {},
    });
  }

  async function readyInFirst(score: number): Promise<void> {
    await find(first, score);
    const { id } = await onlyLead();
    await repositories.lead.update(id, {
      channel: "direct",
      channelReason: "Writes there",
      draftFailedAt: new Date(),
      draftRequestedAt: new Date(),
      messages: DRAFT,
      status: "ready",
    });
    sentJobs.length = 0;
  }

  async function readLater(): Promise<void> {
    const { id: leadId } = await onlyLead();
    await deliverJobs([{ type: "lead.enrich", leadId, factsOnly: true }]);
  }

  beforeEach(async () => {
    env.TREG_TOKEN = "treg-test-token";
    await target(first, []);
    await target(second, []);
  });

  it.each([
    { chosen: "first", excluded: ["Tern", "Orbit"], status: "ready", who: "only the best one" },
    { chosen: "second", excluded: ["Orbit", "Orbit"], status: "hidden", who: "each of them" },
  ] as const)(
    "is $status in the $chosen one when $who excludes it",
    async ({ chosen, excluded, status }) => {
      await seedRobin();
      await exclude(first, excluded[0]);
      await exclude(second, excluded[1]);
      await find(first, 80);
      await find(second, 90);

      await runJobs();

      const { campaignId } = chosen === "first" ? first : second;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
    },
  );

  describe("which both exclude one after the other", () => {
    async function excludeLater(campaign: Subscriber): Promise<void> {
      const { campaignId, id } = campaign;
      const before = await findCampaignProduct(id, campaignId);
      assert.ok(before !== null);
      await startWaiting(before);
      await exclude(campaign, "Orbit");
    }

    async function settle({ campaignId, id: productId }: Subscriber): Promise<void> {
      await settleWaitingChanges({ campaignId, productId });
    }

    function recheck(leadId: string): EngineMessage {
      return { type: "lead.recheck", leadId, news: ["Orbit"] };
    }

    function lookUpNew(leadId: string): EngineMessage {
      return { type: "lead.enrich", leadId };
    }

    async function seedFound(status: LeadStatus): Promise<string> {
      await seedRobin();
      await find(first, 90);
      await find(second, 80);
      const { id } = await onlyLead();
      await setStatus(id, status);
      return id;
    }

    it.each([
      { jobOf: lookUpNew, status: "new", what: "a new lead" },
      { jobOf: recheck, status: "ready", what: "a ready one that is judged again" },
    ] as const)("is hidden once both have settled, as $what", async ({ jobOf, status }) => {
      const id = await seedFound(status);
      await excludeLater(first);
      const data = { updatedAt: new Date(Date.now() - time.ONE_HOUR) };
      await prisma.campaign.updateMany({ data });
      await prisma.product.updateMany({ data });
      await excludeLater(second);
      sentJobs.length = 0;

      await deliverJobs([jobOf(id)]);
      const [waiting] = sentJobs;
      assert.ok(waiting !== undefined);
      expect(sentJobs).toMatchObject([jobOf(id)]);
      expect(jobDelays.get(waiting)).toBeGreaterThan(time.TWO_MINUTES / time.ONE_SECOND);
      await settle(first);
      const again = sentJobs.filter((job) => job.type === waiting.type);
      sentJobs.length = 0;
      await deliverJobs(again);
      expect(sentJobs).toMatchObject([jobOf(id)]);
      await expect(onlyLead()).resolves.toMatchObject({ status });
      await settle(second);
      await deliverJobs(sentJobs.splice(0).filter((job) => job.type === waiting.type));

      await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
    });

    it("waits no longer than for a change of its own campaign", async () => {
      const leadId = await seedFound("new");
      await excludeLater(second);
      const waitedFor = new Date(
        Date.now() - engineConstants.targetingChanges.longestHoldMs,
      ).toISOString();
      sentJobs.length = 0;

      await deliverJobs([{ type: "lead.enrich", leadId, waitedFor }]);

      await expect(onlyLead()).resolves.toMatchObject({ status: "ready" });
    });
  });

  describe("when it was ready in the first before its profile is read", () => {
    let lookups: Request[];

    beforeEach(async () => {
      await seedRobin({ enrichedAt: null });
      await exclude(first, "Orbit");
      lookups = answerFetch(COMPANY_URL, () => companyIn("DE", "orbit.example"));
    });

    it("moves to the other one without its draft, and pays for nothing", async () => {
      await readyInFirst(90);
      const topSignalId = await find(second, 80);
      await exclude(second, "Tern");

      await readLater();

      const { campaignId } = second;
      const moved = { campaignId, status: "ready", topScore: 80, topSignalId };
      await expect(onlyLead()).resolves.toMatchObject(moved);
      await expectNoDraft();
      expect([...lookups, ...sentJobs]).toEqual([]);
      await expect(prisma.providerUsage.count()).resolves.toBe(0);
    });

    it("stays with its draft when somebody approached the person", async () => {
      await readyInFirst(90);
      await find(second, 80);
      const { id } = await onlyLead();
      await repositories.lead.update(id, { approachedAt: new Date() });

      await readLater();

      await expect(onlyLead()).resolves.toMatchObject({
        campaignId: first.campaignId,
        messages: DRAFT,
        person: { enrichedAt: expect.any(Date) },
        status: "ready",
      });
    });

    it.each([
      { back: "first", draft: "with" },
      { back: "second", draft: "without" },
    ] as const)(
      "is hidden in it when the other one excludes it too, and comes back in the $back one $draft the draft",
      async ({ back }) => {
        await readyInFirst(80);
        await find(second, 90);
        await exclude(second, "Orbit");

        await readLater();

        const inFirst = { campaignId: first.campaignId, messages: DRAFT };
        await expect(onlyLead()).resolves.toMatchObject({ ...inFirst, status: "hidden" });
        expect([...lookups, ...sentJobs]).toEqual([]);

        const campaign = back === "first" ? first : second;
        const { campaignId, id: productId } = campaign;
        await exclude(campaign, "Tern");
        await bringBackLeads({ campaignId, productId });
        await runJobs();

        await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready" });
        await (back === "first"
          ? expect(onlyLead()).resolves.toMatchObject(inFirst)
          : expectNoDraft());
      },
    );
  });
});

describe("a lead that may move to a campaign whose post shows another employer on D1 (integration)", () => {
  beforeEach(async () => {
    env.TREG_TOKEN = "treg-test-token";
    await seedRobin({ country: "ES" });
    await find(first, 90);
    await find(second, 80, joining("Newco", "newco.example"));
    sentJobs.length = 0;
  });

  it.each([
    { country: "US", fits: "does not fit", status: "hidden" },
    { country: "FR", fits: "fits", status: "ready" },
  ] as const)(
    "is $status once that employer is looked up and $fits, and pays for it once",
    async ({ country: place, status }) => {
      const lookups = answerFetch(COMPANY_URL, () => newcoIn(place));
      const lead = await onlyLead();

      await lookUp(lead);

      const { campaignId } = status === "ready" ? second : first;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
      expect(lookups).toHaveLength(1);
      await expect(lookups[0]?.json()).resolves.toEqual({ domain: "newco.example" });

      await setStatus(lead.id, "new");
      await lookUp(lead);

      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
      expect(lookups).toHaveLength(1);
    },
  );

  it("goes to the next campaign that fits when that employer does not", async () => {
    const third = await addCampaign(first);
    await target(third, ["Spain"]);
    await find(third, 75);
    const lookups = answerFetch(COMPANY_URL, () => newcoIn("US"));

    await lookUp(await onlyLead());

    const { campaignId } = third;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
    expect(lookups).toHaveLength(1);
  });

  it("waits, and asks nothing, while another job asks about that employer", async () => {
    const lead = await onlyLead();
    const lookups: Request[] = [];
    routeFetch(COMPANY_URL, async (request) => {
      lookups.push(request);
      await lookUp(lead);
      return newcoIn("US");
    });

    await lookUp(lead);

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: lead.id, companyWaits: 1 }]);
    await runJobs();
    const { campaignId } = first;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "hidden" });
    expect(lookups).toHaveLength(1);
  });

  it("moves there unchecked, and asks nothing, past the monthly ceiling", async () => {
    const lookups = answerFetch(COMPANY_URL, () => newcoIn("US"));
    await spendLookupBudget();

    await lookUp(await onlyLead());

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready" });
    expect(lookups).toEqual([]);
  });

  it("asks once about an employer that both campaigns name, also when the lookup fails", async () => {
    await prisma.signal.updateMany({ data: { kind: "asking" } });
    await prisma.company.updateMany({ data: { country: null, enrichedAt: null } });
    await prisma.person.updateMany({ data: { location: "Paris, France" } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lookups = answerFetch(
      COMPANY_URL,
      () => new Response(null, { status: httpStatus.SERVICE_UNAVAILABLE }),
    );

    await lookUp(await onlyLead());

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready" });
    expect(lookups).toHaveLength(1);
  });
});

describe("a lead whose best post changes while its employer is looked up on D1 (integration)", () => {
  it.each([
    { country: "US", fits: "does not fit", status: "hidden" },
    { country: "DE", fits: "fits", status: "ready" },
  ] as const)(
    "is $status once the employer that the new post shows is looked up too and $fits, each once",
    async ({ country: place, status }) => {
      env.TREG_TOKEN = "treg-test-token";
      await seedRobin({ country: null, domain: "orbit.example", enrichedAt: null });
      await find(first, 80);
      const asked: unknown[] = [];
      routeFetch(COMPANY_URL, async (request) => {
        asked.push(await request.json());

        if (asked.length > 1) {
          return newcoIn(place);
        }

        await find(first, 95, joining("Newco", "newco.example"));
        return companyIn("DE", "orbit.example");
      });

      await lookUp(await onlyLead());
      await runJobs();

      const { campaignId } = first;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status, topScore: 95 });
      expect(asked).toEqual([{ domain: "orbit.example" }, { domain: "newco.example" }]);
    },
  );
});

describe("a lead that no campaign takes because of where the person is on D1 (integration)", () => {
  beforeEach(async () => {
    env.TREG_TOKEN = "treg-test-token";
    await seedRobin({ country: "ES", domain: "orbit.example" }, { location: "Madrid, Spain" });
    await find(first, 90);
  });

  it.each([
    { country: "US", status: "hidden", where: "is not in a targeted country" },
    { country: "FR", status: "ready", where: "is in a targeted country" },
  ] as const)(
    "is $status once the employer that a lower post names is looked up and $where, and pays for it once",
    async ({ country: place, status }) => {
      await find(second, 80, joining("Newco", "newco.example"));
      const lookups = answerFetch(COMPANY_URL, () => newcoIn(place));
      const lead = await onlyLead();

      await lookUp(lead);

      const { campaignId } = status === "ready" ? second : first;
      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
      expect(lookups).toHaveLength(1);
      await expect(lookups[0]?.json()).resolves.toEqual({ domain: "newco.example" });

      await setStatus(lead.id, "new");
      await lookUp(lead);

      await expect(onlyLead()).resolves.toMatchObject({ campaignId, status });
      expect(lookups).toHaveLength(1);
    },
  );

  it.each<{ post?: PostSeed; prepare?: () => Promise<unknown>; what: string }>([
    {
      what: "that employer is the founder's own company",
      post: joining("campaigns", "campaigns.example"),
    },
    {
      what: "the post of yet another campaign names the founder's own company",
      prepare: async () => {
        const third = await addCampaign(first);
        await target(third, ["France"]);
        await find(third, 75, joining("campaigns", "campaigns.example"));
      },
    },
    {
      what: "the campaign excludes that employer by name",
      prepare: async () => exclude(second, "Newco"),
    },
    {
      what: "the campaign excludes that employer by website",
      prepare: async () => exclude(second, "https://newco.example/"),
    },
    {
      what: "the campaign excludes that employer and has no targets",
      prepare: async () => {
        await target(second, []);
        await exclude(second, "Newco");
      },
    },
    {
      what: "the campaign excludes a word in the person's bio",
      prepare: async () => {
        await prisma.person.updateMany({ data: { headline: RECRUITER } });
        await exclude(second, "recruiter");
      },
    },
    {
      what: "that employer is already known",
      prepare: async () => {
        const known = { country: "US", domain: "newco.example", name: "Newco" };
        await prisma.company.create({ data: { ...known, enrichedAt: new Date() } });
      },
    },
    {
      what: "only its name is known",
      post: { signal: { companyName: "Newco" } },
      prepare: async () => prisma.person.updateMany({ data: { company: null, companyId: null } }),
    },
    { what: "the monthly ceiling is reached", prepare: spendLookupBudget },
  ])("stays hidden, and asks nothing, when $what", async ({ post, prepare }) => {
    await find(second, 80, post ?? joining("Newco", "newco.example"));
    await prepare?.();
    const lookups = answerFetch(COMPANY_URL, () => newcoIn("FR"));
    const searches: Request[] = [];
    routeAddress(COMPANY_SEARCH_ADDRESS, async (request) => {
      searches.push(request);
      return Response.json({ elements: [] });
    });

    await lookUp(await onlyLead());

    const { campaignId } = first;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "hidden" });
    expect([...lookups, ...searches]).toEqual([]);
  });

  it("goes to a campaign that takes them, and asks nothing", async () => {
    const third = await addCampaign(first);
    await target(third, ["Spain"]);
    await find(second, 80, joining("Newco", "newco.example"));
    await find(third, 75);
    const lookups = answerFetch(COMPANY_URL, () => newcoIn("FR"));

    await lookUp(await onlyLead());

    const { campaignId } = third;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
    expect(lookups).toEqual([]);
  });

  it("asks once in a job about an employer that a post names and that they work for, and again in the next when that fails", async () => {
    await prisma.company.updateMany({ data: { country: null, enrichedAt: null } });
    await find(second, 80, joining("Orbit", "orbit.example"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = answerFetch(
      COMPANY_URL,
      () => new Response(null, { status: httpStatus.SERVICE_UNAVAILABLE }),
    );
    const lead = await onlyLead();

    await lookUp(lead);

    await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
    expect(failed).toHaveLength(1);

    await setStatus(lead.id, "new");
    const lookups = answerFetch(COMPANY_URL, () => companyIn("FR", "orbit.example"));
    await lookUp(lead);

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready" });
    expect(lookups).toHaveLength(1);
  });

  it(
    "asks about the employers that the posts name from the best score down, each once, until one fits",
    async () => {
      const campaigns = [first, second, await addCampaign(first)];
      await Promise.all(campaigns.map(async (campaign) => target(campaign, ["France"])));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const place = fc.constantFrom("FR", "US", null);

      await fc.assert(
        fc.asyncProperty(
          fc.tuple(...campaigns.map(() => fc.constantFrom(...employerDomains))),
          fc.record({ "acme.example": place, "globex.example": place, "newco.example": place }),
          async (named, places) => {
            await prisma.lead.deleteMany();
            await prisma.signal.deleteMany();
            await prisma.company.deleteMany({ where: { domain: { in: [...employerDomains] } } });
            const asked: string[] = [];
            routeFetch(COMPANY_URL, async (request) => {
              const { domain } = AskedSchema.parse(await request.json());
              const answer = places[domain];
              asked.push(domain);

              return answer === null
                ? new Response(null, { status: httpStatus.SERVICE_UNAVAILABLE })
                : companyIn(answer, domain);
            });

            for (const [index, domain] of named.entries()) {
              await find(campaigns[index] ?? first, 90 - index, joining(domain, domain));
            }

            await lookUp(await onlyLead());

            const fitting = named.findIndex((domain) => places[domain] === "FR");
            const isHidden = fitting === -1;
            await expect(onlyLead()).resolves.toMatchObject({
              campaignId: campaigns[isHidden ? 0 : fitting]?.campaignId,
              status: isHidden ? "hidden" : "ready",
            });
            expect(asked).toEqual([...new Set(isHidden ? named : named.slice(0, fitting + 1))]);
          },
        ),
        { numRuns: 15 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("a lead that two jobs change at the same moment on D1 (integration)", () => {
  function beforeNextWrite(run: () => Promise<unknown>): void {
    const { lead } = repositories;
    const update = lead.updateIfPlaceUnchanged.bind(lead);
    vi.spyOn(lead, "updateIfPlaceUnchanged").mockImplementationOnce(async (...input) => {
      await run();
      return update(...input);
    });
  }

  it("is left to the lookup of the campaign that took it meanwhile", async () => {
    await seedRobin({ country: "DE" });
    await find(first, 80);
    const lead = await onlyLead();
    sentJobs.length = 0;
    beforeNextWrite(async () => find(second, 90));

    await lookUp(lead);

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "new", topScore: 90 });
    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: lead.id }]);
  });

  it("is shown when a campaign that it fits graded the person just before it was hidden", async () => {
    await seedRobin({ country: "FR" });
    await find(first, 80);
    const lead = await onlyLead();
    beforeNextWrite(async () => find(second, 75));

    await lookUp(lead);

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
  });

  it("has its employer looked up when a post graded just before it was hidden names one", async () => {
    env.TREG_TOKEN = "treg-test-token";
    await seedRobin({ country: "ES" }, { location: "Madrid, Spain" });
    await find(first, 80);
    const lead = await onlyLead();
    beforeNextWrite(async () => find(second, 75, joining("Newco", "newco.example")));
    const lookups = answerFetch(COMPANY_URL, () => newcoIn("FR"));

    await lookUp(lead);

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
    expect(lookups).toHaveLength(1);
  });

  it("is looked up again when it is hidden before the grade of another campaign is linked", async () => {
    await seedRobin({ country: "FR" });
    await find(first, 80);
    const lead = await onlyLead();
    const { signalGrade } = repositories;
    const link = signalGrade.linkToLead.bind(signalGrade);
    vi.spyOn(signalGrade, "linkToLead").mockImplementationOnce(async (...input) => {
      await runJobs();
      await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
      await link(...input);
    });

    await find(second, 75);

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: lead.id }]);
    await runJobs();
    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
  });

  it("is looked up again when it is hidden just before another campaign reads it", async () => {
    await seedRobin({ country: "FR" });
    await find(first, 80);
    const { id: leadId } = await onlyLead();
    const { lead } = repositories;
    const upsert = lead.upsertForPerson.bind(lead);
    const client = leadClient({
      read:
        (run) =>
        async (...input) => {
          await runJobs();
          await expect(onlyLead()).resolves.toMatchObject({ status: "hidden" });
          return run(...input);
        },
      write: (run) => run,
    });
    vi.spyOn(lead, "upsertForPerson").mockImplementationOnce(async (found) =>
      upsert(found, client),
    );

    await find(second, 75);

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId }]);
    await runJobs();
    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "ready", topScore: 75 });
  });

  it("is not hidden in a campaign that took it while its lookup could not be queued", async () => {
    await seedRobin({ country: "FR" });
    await find(first, 80);
    await runJobs();
    await target(first, ["France"]);
    const { lead } = repositories;
    const move = lead.moveStatus.bind(lead);
    vi.spyOn(lead, "moveStatus").mockImplementationOnce(async (...input) => {
      const moved = await move(...input);
      await find(second, 90);
      failNextSend(new Error("Queue is down"));
      return moved;
    });

    await expect(
      bringBackLeads({ campaignId: first.campaignId, productId: first.id }),
    ).rejects.toThrow("Queue is down");

    const { campaignId } = second;
    await expect(onlyLead()).resolves.toMatchObject({ campaignId, status: "new" });
  });

  it("is gone, and not tried again, when its campaign is deleted while it is looked up", async () => {
    await seedRobin({ country: "FR" });
    await find(second, 80);
    const lead = await onlyLead();
    const { signalGrade } = repositories;
    const list = signalGrade.listByLeadIds.bind(signalGrade);
    vi.spyOn(signalGrade, "listByLeadIds")
      .mockImplementationOnce(list)
      .mockImplementationOnce(async (...input) => {
        await prisma.campaign.delete({ where: { id: second.campaignId } });
        return list(...input);
      });

    await expect(lookUp(lead)).resolves.toBe("acknowledged");

    await expect(prisma.lead.count()).resolves.toBe(0);
  });

  it("is tried again later when it never stops changing", async () => {
    await seedRobin();
    await find(first, 80);
    const lead = await onlyLead();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repositories.lead, "updateIfPlaceUnchanged").mockResolvedValue(false);

    await expect(lookUp(lead)).resolves.toMatchObject({ retryAfterSeconds: expect.any(Number) });

    await expect(onlyLead()).resolves.toMatchObject({ status: "new" });
  });

  it(
    "ends ready in a campaign it fits, or hidden when it fits none, and counts once for each, in whatever order jobs run",
    async () => {
      const third = await addCampaign(first);
      const campaigns = [first, second, third];
      const queries = new Map<string, string>();

      for (const campaign of campaigns) {
        const { campaignId } = campaign;
        queries.set(campaignId, await searchOf(campaign, `late invoices ${campaignId}`));
      }

      const seen = fc.record({
        isRepeated: fc.boolean(),
        score: fc.integer({ min: 70, max: 73 }),
        target: country,
        widensTo: fc.option(country, { freq: 1, nil: undefined }),
      });
      await seedRobin({ country: "DE" });

      await fc.assert(
        fc.asyncProperty(
          fc.array(seen, { minLength: 2, maxLength: 3 }),
          fc.nat({ max: 2 }),
          fc.scheduler(),
          async (founds, slowIndex, scheduler) => {
            await prisma.lead.deleteMany();
            await prisma.signal.deleteMany();
            await prisma.productQuery.updateMany({ data: { leadCount: 0 } });
            sentJobs.length = 0;
            vi.restoreAllMocks();

            const posts = await Promise.all(
              founds.map(async ({ score, target: place }, index) => {
                const campaign = campaigns[index] ?? first;
                await target(campaign, [place]);
                const signalId = await seedPost();
                await grade(campaign, signalId, score, {
                  queryId: queries.get(campaign.campaignId),
                });
                return { campaign, signalId };
              }),
            );
            const { lead, signalGrade } = repositories;
            const running: Promise<unknown>[] = [];
            const firstLookup = Promise.withResolvers<undefined>();
            const start = (jobs: EngineMessage[]) => {
              running.push(
                ...jobs.map(async (job) => {
                  await deliverJobs([job]);
                  firstLookup.resolve(undefined);
                }),
              );
            };
            const inOrder = {
              link: scheduler.scheduleFunction(signalGrade.linkToLead.bind(signalGrade)),
              list: scheduler.scheduleFunction(signalGrade.listByLeadIds.bind(signalGrade)),
              move: scheduler.scheduleFunction(lead.moveToCampaign.bind(lead)),
              update: scheduler.scheduleFunction(lead.updateIfPlaceUnchanged.bind(lead)),
            };
            const upsert = lead.upsertForPerson.bind(lead);
            const step: Step = (run) => scheduler.scheduleFunction(run);
            const slowRead: Step =
              (run) =>
              async (...input) => {
                await firstLookup.promise;
                return step(run)(...input);
              };
            vi.spyOn(signalGrade, "linkToLead").mockImplementation(async (...input) => {
              start(sentJobs.splice(0));
              await inOrder.link(...input);
            });
            vi.spyOn(signalGrade, "listByLeadIds").mockImplementation(inOrder.list);
            vi.spyOn(lead, "moveToCampaign").mockImplementation(inOrder.move);
            vi.spyOn(lead, "updateIfPlaceUnchanged").mockImplementation(inOrder.update);
            vi.spyOn(lead, "upsertForPerson").mockImplementation(async (found) => {
              const isSlow = found.campaignId === campaigns[slowIndex]?.campaignId;
              return upsert(found, leadClient({ read: isSlow ? slowRead : step, write: step }));
            });

            const widen = async ({ campaign }: (typeof posts)[number], place: string) => {
              const { targetLocations } = await prisma.campaign.findUniqueOrThrow({
                where: { id: campaign.campaignId },
              });
              await target(campaign, [String((targetLocations as string[])[0]), place]);
              const { campaignId, id: productId } = campaign;
              await bringBackLeads({ campaignId, productId });
            };

            await scheduler.waitFor(
              (async () => {
                await Promise.all(
                  posts.flatMap((post, index) => {
                    const { isRepeated = false, widensTo: place } = founds[index] ?? {};
                    return [
                      makeLeads(post.campaign, [post.signalId]),
                      ...(isRepeated ? [makeLeads(post.campaign, [post.signalId])] : []),
                      ...(place === undefined ? [] : [widen(post, place)]),
                    ];
                  }),
                );

                while (running.length > 0 || sentJobs.length > 0) {
                  start(sentJobs.splice(0));
                  await Promise.all(running.splice(0));
                }
              })(),
            );

            const fitting = posts.filter((_, index) =>
              [founds[index]?.target, founds[index]?.widensTo].includes("Germany"),
            );
            const { campaignId, status } = await onlyLead();
            expect(status).toBe(fitting.length > 0 ? "ready" : "hidden");
            expect(
              status === "hidden" ||
                fitting.some(({ campaign }) => campaign.campaignId === campaignId),
            ).toBe(true);
            const counts = await leadCounts();
            expect(counts[String(queries.get(campaignId))]).toBe(1);
            expect(Math.max(...Object.values(counts))).toBe(1);
          },
        ),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("undoing a rejection in one of two campaigns on D1 (integration)", () => {
  it("raises the similar people of that campaign only", async () => {
    await changeProduct(first.id, { targetLocations: [] });
    await target(second, []);
    const LOWERED = { filterReason: "like_rejected", fit: 80, gradedAt: new Date(), intent: 90 };
    const consultant = { person: { role: "Consultant" } };
    const lead = { rejectionCode: RejectionCode.wrong_role, status: "rejected" } as const;
    const [undone] = [
      await seedLead(second, { ...consultant, lead }),
      await seedLead(second, { ...consultant, lead }),
    ];
    const lowered = async (campaign: Subscriber) => {
      const { id } = await seedLead(campaign, {
        ...consultant,
        grade: { score: 78 },
        lead: { status: "ready", topScore: 78 },
      });
      await prisma.signalGrade.updateMany({ where: { leadId: id }, data: LOWERED });
      return id;
    };
    const ofSecond = await lowered(second);
    const ofFirst = await lowered(first);
    const inBoth = await lowered(first);
    await grade(second, await seedPost(), 78, { ...LOWERED, leadId: inBoth });

    await undoOutcome(first.organizationId, undone.id, "rejected");
    await runJobs();

    const scoreOf = async (id: string) => (await storedLead(id)).topScore;
    await expect(scoreOf(ofSecond)).resolves.toBe(86);
    await expect(scoreOf(ofFirst)).resolves.toBe(78);
    await expect(scoreOf(inBoth)).resolves.toBe(78);
    await expect(storedLead(undone.id)).resolves.toMatchObject({ campaignId: second.campaignId });
    const grades = await repositories.signalGrade.listByLeadIds([inBoth]);
    expect(grades.map(({ campaignId, score }) => [campaignId, score])).toEqual([
      [second.campaignId, 86],
      [first.campaignId, 78],
    ]);
  });
});

describe("a competitor that two campaigns watch on D1 (integration)", () => {
  async function watchRival(product: Subscriber): Promise<string> {
    const { query } = await subscribeProduct({
      product,
      source: "x",
      kind: "engaging",
      spec: { type: "followers", domain: RIVAL.domain, xHandle: "rivalhq" },
    });

    return query.id;
  }

  async function watched(campaignId?: string): Promise<unknown[]> {
    const caller = toolCaller(first.organizationId);
    const answer = await getProductTool.call(caller, { campaign_id: campaignId });
    return WatchingSchema.parse(answer).watching.competitors;
  }

  async function queriesToRead(): Promise<number> {
    let queries = 0;
    const before = observeD1Queries(() => {
      queries += 1;
    });
    await watched();
    observeD1Queries(before);

    return queries;
  }

  beforeEach(async () => {
    const competitors = [{ ...RIVAL, xHandle: "rivalhq" }];
    await prisma.product.update({ where: { id: first.id }, data: { competitors } });
  });

  it("counts a person whom it brings to both once, and for each campaign", async () => {
    const queryId = await watchRival(first);
    await expect(watchRival(second)).resolves.toBe(queryId);
    sentJobs.length = 0;
    await seedRobin({ country: "FR" });

    await find(first, 80, { queryId });
    await find(second, 90, { queryId });
    await runJobs();

    const { domain, name } = RIVAL;
    const once = [{ domain, leads_found: 1, name, watched: true }];
    await expect(onlyLead()).resolves.toMatchObject({ campaignId: second.campaignId });
    await expect(watched(first.campaignId)).resolves.toEqual(once);
    await expect(watched(second.campaignId)).resolves.toEqual(once);
    await expect(watched()).resolves.toEqual(once);
  });

  it("takes as many queries to read for four campaigns as for two", async () => {
    await watchRival(first);
    await watchRival(second);
    const forTwo = await queriesToRead();

    await watchRival(await addCampaign(first));
    await watchRival(await addCampaign(first));

    expect(forTwo).toBeGreaterThan(0);
    await expect(queriesToRead()).resolves.toBe(forTwo);
  });
});
