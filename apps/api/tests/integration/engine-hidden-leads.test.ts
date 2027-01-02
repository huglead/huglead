import {
  type CampaignProduct,
  type LeadMessageState,
  type LeadStatus,
  type Prisma,
  prisma,
  repositories,
} from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";
import { engineConstants } from "../../src/engine/constants.js";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { ensurePerson } from "../../src/engine/enrichment/lead-person.js";
import { createLeads } from "../../src/engine/grading/create-leads.js";
import { nameCompany } from "../../src/engine/grading/name-company.js";
import { applyTargetingJob } from "../../src/engine/jobs/apply-targeting.job.js";
import { buildProfileJob } from "../../src/engine/jobs/build-profile.job.js";
import type { EngineMessage, EngineMessageOf } from "../../src/engine/messages.js";
import { recordOutcome, undoOutcome } from "../../src/engine/outcomes.js";
import { profileHash } from "../../src/engine/person.js";
import { previewConstants } from "../../src/engine/preview/constants.js";
import { endOldAttempts } from "../../src/engine/sending/attempts.js";
import { setLeadStatus } from "../../src/engine/set-status.js";
import { storeSignals } from "../../src/engine/signals.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { settleWaitingChanges, startWaiting } from "../../src/engine/targeting/settle-targeting.js";
import { env } from "../../src/env.js";
import { claimOnce, releaseClaim } from "../../src/lib/claims.js";
import { addCampaign, changeProduct, type ProductData } from "../helpers/campaign-product.js";
import {
  failNextSend,
  jobDelays,
  sentJobs,
  env as workerEnv,
} from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { type LeadSeed, seedLead, storedLead, written } from "../helpers/engine-leads.js";
import { RETRIED } from "../helpers/engine-poll.js";
import { answerModel, deliverJobs } from "../helpers/engine-profile.js";
import {
  deliverGradeJobs,
  memorySource,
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
import { answerGrades } from "../helpers/grader.js";
import {
  answerLinkedIn,
  answerNoPersonSearch,
  LINKEDIN_URL,
  linkedInAnswer,
  linkedInProfileCall,
  PEOPLE_ENRICH_URL,
  PEOPLE_SEARCH_URL,
  REDDIT_URL,
} from "../helpers/person-lookups.js";
import { previewTimes, seedUnpaid, subscribePaying } from "../helpers/preview.js";
import { redditUser, SCRAPE_URL } from "../helpers/reddit-answers.js";
import { NO_TARGETS } from "../helpers/targets.js";

const COMPANY_URL = "https://treg.to/call/treg.companies.enrich";
const COMPANY_SEARCH_URL = "https://treg.to/call/harvestapi.linkedin.company.search";
const DOMAIN = "orbit.example";
const ORBIT = {
  name: "Orbit Labs",
  domain: DOMAIN,
  website: null,
  linkedin_url: null,
  industry: "Software Development",
  company_type: "Privately Held",
  employees: "51-200",
  location: "Berlin, Germany",
  country: "DE",
  description: null,
};
const TARGETS = {
  targetCompanySizes: ["51-200"],
  targetCompanyTypes: ["Private company"],
  targetIndustries: ["Software"],
  targetLocations: ["Germany"],
  targetTitles: ["Operations manager"],
};
const NOTHING_CHANGED: Omit<EngineMessageOf<"targeting.apply">, "campaignId" | "productId"> = {
  type: "targeting.apply",
  addedCompetitors: [],
  addedKeywords: [],
  changedAt: new Date(0).toISOString(),
  haveTargetsChanged: false,
  removedCompetitors: [],
  removedKeywords: [],
};

const onLinkedIn = {
  lead: { personKey: LINKEDIN_URL },
  signal: { authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
} satisfies LeadSeed;
const RECRUITER = "Recruiter for startups";

type Competitor = CampaignProduct["competitors"][number];
type ProductChange = Partial<ProductData>;

let product: Subscriber;

async function change(data: ProductChange): Promise<void> {
  await changeProduct(product.id, data);
}

function answerCompany(output: object = {}): Request[] {
  return answerFetch(COMPANY_URL, () =>
    Response.json({ output: { ...ORBIT, ...output }, raw: {} }),
  );
}

async function seedAtOrbit({ person, ...seed }: LeadSeed = {}) {
  const { id: companyId } = await repositories.company.findOrCreate({ domain: DOMAIN });

  return seedLead(product, {
    ...seed,
    person: { companyId, company: "Orbit", enrichedAt: new Date(), ...person },
  });
}

async function seedHidden(company: Partial<Prisma.CompanyUncheckedCreateInput>, seed?: LeadSeed) {
  const { id: companyId } = await prisma.company.create({
    data: { domain: `${randomUUID()}.example`, enrichedAt: new Date(), ...company },
  });

  return seedLead(product, {
    ...seed,
    lead: { status: "hidden", ...seed?.lead },
    person: { companyId, ...seed?.person },
  });
}

async function deliver(
  message: EngineMessage,
  attempts = 1,
): Promise<ReturnType<typeof outcomes.get>> {
  const id = randomUUID();
  await consumeEngineBatch(batchOf(delivery(id, message, attempts)));

  return outcomes.get(id);
}

async function enrich(leadId: string) {
  return deliver({ type: "lead.enrich", leadId });
}

async function applyChange() {
  const { campaignId, id: productId } = product;
  return deliver({ ...NOTHING_CHANGED, productId, campaignId });
}

async function statusOf(leadId: string): Promise<LeadStatus> {
  return (await storedLead(leadId)).status;
}

function onceHidden(run: () => Promise<void>): void {
  const update = repositories.lead.updateIfPlaceUnchanged.bind(repositories.lead);
  let wasHidden = false;

  vi.spyOn(repositories.lead, "updateIfPlaceUnchanged").mockImplementation(async (...input) => {
    const [, data] = input;
    const isUpdated = await update(...input);

    if (data.status === "hidden" && !wasHidden) {
      wasHidden = true;
      await run();
    }

    return isUpdated;
  });
}

function enrichJobs(): Array<EngineMessageOf<"lead.enrich">> {
  return sentJobs.filter((job) => job.type === "lead.enrich");
}

function lookedUpAgain(): string[] {
  return enrichJobs().map(({ leadId }) => leadId);
}

beforeEach(async () => {
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  await resetEngine();
  await prisma.company.deleteMany();
  product = await seedReadySubscriber("hidden-leads");
  await change(TARGETS);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("hiding a lead that does not match the targeting on D1 (integration)", () => {
  it.each<{ company?: object; exclusions?: string[]; person?: LeadSeed["person"]; what: string }>([
    {
      what: "in another country",
      company: { country: "FR", location: "Paris, France" },
      person: { location: "Lyon, France" },
    },
    { what: "in another industry", company: { industry: "Hospitals and Health Care" } },
    { what: "of another size", company: { employees: "10,001+ employees" } },
    { what: "of another type", company: { company_type: "Public Company" } },
    { what: "with an excluded name", exclusions: ["orbit labs"] },
    { what: "with an excluded website", exclusions: ["https://orbit.example"] },
  ])("hides a lead at a company $what, and writes no message", async (row) => {
    await change({ exclusions: row.exclusions ?? [] });
    const { id } = await seedAtOrbit({ person: row.person });
    const lookups = answerCompany(row.company);

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(storedLead(id)).resolves.toMatchObject({
      status: "hidden",
      messages: {},
      rejectionCode: null,
      rejectionReason: null,
    });
    expect(lookups).toHaveLength(1);
    expect(sentJobs).toEqual([]);
  });

  it.each<{ company?: object; person?: LeadSeed["person"]; what: string }>([
    { what: "everything fits" },
    {
      what: "only the person is in a target country",
      company: { country: "FR", location: null },
      person: { location: "Berlin, Germany" },
    },
    {
      what: "the vendor knows no fact",
      company: {
        country: null,
        location: null,
        industry: null,
        employees: null,
        company_type: null,
      },
    },
    {
      what: "no fact can be read",
      company: {
        country: "Atlantis",
        location: "Atlanta, Georgia",
        industry: "Basket weaving",
        employees: "several",
        company_type: "Partnership",
      },
    },
    {
      what: "a place ends in the code of a state and of another country",
      company: { country: null, location: "Los Angeles, California, CA" },
      person: { location: "Back Bay, Boston, MA" },
    },
    {
      what: "the vendor answers about another company",
      company: { domain: "other.example", country: "FR" },
    },
    {
      what: "the company does not have the name of the employer",
      company: { name: "Tern", country: "FR", location: null },
    },
    { what: "only the title is another one", person: { role: "Nurse" } },
  ])("makes a lead ready, without a draft, when $what", async ({ company, person }) => {
    const { id } = await seedAtOrbit({ person });
    answerCompany(company);

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("ready");
    expect(sentJobs).toEqual([]);
  });

  it("hides nothing for a product without targets that excludes another company", async () => {
    await change({ ...NO_TARGETS, exclusions: ["Tern", "tern.example"] });
    const { id } = await seedAtOrbit({ person: { location: "Lyon, France" } });
    answerCompany({ country: "FR", industry: "Restaurants", employees: "1-10" });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  const GUESSED_PAGE = "https://linkedin.com/company/orbit-grill";
  const GRILL = {
    country: "FR",
    domain: null,
    employees: "10,001+",
    industry: "Restaurants",
    linkedin_url: GUESSED_PAGE,
    location: "Paris, France",
    name: "Orbit",
  };

  async function storeGrill() {
    return prisma.company.create({
      data: {
        country: "FR",
        enrichedAt: new Date(),
        industry: "Restaurants",
        linkedinUrl: GUESSED_PAGE,
        location: "Paris, France",
        name: "Orbit",
        size: "10,001+",
      },
    });
  }

  function answerNameOnly(): Request[] {
    answerLinkedIn({ currentPosition: [{ companyName: "Orbit", position: "VP Sales" }] });
    routeAddress(COMPANY_SEARCH_URL, async () =>
      Response.json({ elements: [{ name: "Orbit", universalName: "orbit-grill" }] }),
    );

    return answerCompany(GRILL);
  }

  it("judges nobody by a company it found by name alone, and keeps it off the shared person", async () => {
    const lookups = answerNameOnly();
    const other = await seedReadySubscriber("orbit-guess");
    await changeProduct(other.id, TARGETS);
    const { id } = await seedLead(product, onLinkedIn);

    await expect(enrich(id)).resolves.toBe("acknowledged");
    const { personKey } = onLinkedIn.lead;
    const { id: next } = await seedLead(other, { ...onLinkedIn, lead: { personKey } });
    await expect(enrich(next)).resolves.toBe("acknowledged");

    await expect(statusOf(id)).resolves.toBe("ready");
    await expect(statusOf(next)).resolves.toBe("ready");
    expect(lookups).toHaveLength(1);
    await expect(prisma.person.findMany()).resolves.toMatchObject([
      { company: "Orbit", companyId: null },
    ]);
  });

  it("still hides who works at an excluded company that only its name is known of", async () => {
    await change({ exclusions: ["orbit"] });
    answerNameOnly();
    const { id } = await seedLead(product, onLinkedIn);

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it.each<{ person: LeadSeed["person"]; what: string }>([
    { person: { company: "Orbit", foundCompanyId: null }, what: "beside a name" },
    { person: { company: null, foundCompanyId: null }, what: "without a name" },
    {
      person: { company: "Orbit", foundCompanyId: "found-before" },
      what: "in place of one a lookup found",
    },
  ])("drops nobody for a company stored $what that nothing proves", async ({ person }) => {
    const { id: companyId } = await storeGrill();
    const { id } = await seedLead(product, {
      person: { ...person, companyId, enrichedAt: new Date() },
    });

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it("goes by the targeting as it is when the company is known, not as it was before", async () => {
    const { id: kept } = await seedAtOrbit();
    routeFetch(COMPANY_URL, async () => {
      await change({ targetLocations: ["France"] });
      return Response.json({ output: { ...ORBIT, country: "FR", location: null }, raw: {} });
    });

    await enrich(kept);

    await expect(statusOf(kept)).resolves.toBe("ready");
  });

  it("goes by the targets of the campaign that found the lead, and brings back only its leads", async () => {
    const { id: ofFirst } = await seedAtOrbit();
    const { id: hiddenInFirst } = await seedHidden({ country: "DE" });
    product = await addCampaign(product, { targetLocations: ["France"] });
    const { id: ofSecond } = await seedAtOrbit();
    answerCompany();

    await enrich(ofFirst);
    await enrich(ofSecond);

    await expect(statusOf(ofFirst)).resolves.toBe("ready");
    await expect(statusOf(ofSecond)).resolves.toBe("hidden");

    await prisma.campaign.update({
      where: { id: product.campaignId },
      data: { targetLocations: ["Germany"] },
    });
    await applyChange();

    expect(lookedUpAgain()).toEqual([ofSecond]);
    await expect(statusOf(hiddenInFirst)).resolves.toBe("hidden");
  });

  it("makes a lead ready when the targeting changes at the moment it is hidden", async () => {
    const { id } = await seedAtOrbit();
    answerCompany({ country: "FR", location: null });
    onceHidden(async () => {
      await change({ targetLocations: ["France"] });
    });

    await enrich(id);
    await applyChange();

    await expect(statusOf(id)).resolves.toBe("ready");
    expect(sentJobs).toEqual([]);
  });

  it("looks a lead up once more when the change itself brings it back first", async () => {
    const { id } = await seedAtOrbit();
    answerCompany({ country: "FR", location: null });
    onceHidden(async () => {
      await change({ targetLocations: ["France"] });
      await applyChange();
    });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("new");
    expect(lookedUpAgain()).toEqual([id]);
  });

  it("leaves a lead alone that the founder decided on, or that is gone, during the lookup", async () => {
    const { id: contacted } = await seedAtOrbit();
    const { id: gone } = await seedAtOrbit();
    routeFetch(COMPANY_URL, async () => {
      await prisma.lead.update({ where: { id: contacted }, data: { status: "contacted" } });
      await prisma.lead.delete({ where: { id: gone } });
      return Response.json({ output: { ...ORBIT, country: "FR", location: null }, raw: {} });
    });

    await enrich(contacted);
    await enrich(gone);

    await expect(statusOf(contacted)).resolves.toBe("contacted");
    await expect(prisma.lead.count()).resolves.toBe(1);
  });

  it("does nothing more for a hidden lead when its job is delivered again", async () => {
    const { id } = await seedAtOrbit();
    const lookups = answerCompany({ country: "FR", location: null });
    await enrich(id);

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(storedLead(id)).resolves.toMatchObject({ status: "hidden", messages: {} });
    expect(lookups).toHaveLength(1);
    expect(sentJobs).toEqual([]);
  });

  it("does not bring a hidden lead back for another signal of the same person", async () => {
    const authorProfileUrl = "https://reddit.com/user/robin";
    const { id } = await seedHidden(
      { country: "FR" },
      { lead: { personKey: authorProfileUrl }, person: { profileUrl: authorProfileUrl } },
    );
    const { query } = await subscribeProduct(phraseQuery(product, "late invoices"), new Date());
    sentJobs.length = 0;
    answerGrades();

    await storeSignals(query, [newSignal("another", { authorProfileUrl })], new Date());
    await deliverGradeJobs();

    await expect(prisma.lead.findMany({ select: { id: true, status: true } })).resolves.toEqual([
      { id, status: "hidden" },
    ]);
    expect(lookedUpAgain()).toEqual([]);
  });
});

describe("hiding a person whose profile has an excluded word on D1 (integration)", () => {
  const TECH_RECRUITER = {
    currentPosition: [{ companyName: "Nova", position: "Technical Recruiter" }],
  };
  const onReddit = {
    lead: { personKey: REDDIT_URL },
    signal: { authorProfileUrl: REDDIT_URL },
  } satisfies LeadSeed;

  function answerBio(bio: string): Request[] {
    return answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: null, bio }));
  }

  function refuse(): Response {
    return new Response(null, { status: httpStatus.PAYMENT_REQUIRED });
  }

  beforeEach(() => {
    env.CONTEXT_DEV_API_KEY = "context-test-key";
  });

  it.each([
    { bio: RECRUITER, exclusion: "recruiter", targets: TARGETS, what: "with targets" },
    { bio: "Runs a JOB-BOARD", exclusion: "job board", targets: NO_TARGETS, what: "without any" },
  ])("hides a lead whose Reddit bio has one, $what", async ({ bio, exclusion, targets }) => {
    await change({ ...targets, exclusions: [exclusion] });
    const lookups = answerBio(bio);
    const { id } = await seedLead(product, onReddit);

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(storedLead(id)).resolves.toMatchObject({
      person: { headline: bio },
      status: "hidden",
    });
    await expect(repositories.leadEvent.listByLeadId(id)).resolves.toEqual([]);
    expect(lookups).toHaveLength(1);
    expect(sentJobs).toEqual([]);
  });

  it.each([
    { exclusion: "recruiter", place: "headline", profile: { headline: RECRUITER } },
    { exclusion: "recruiter", place: "job title", profile: TECH_RECRUITER },
    { exclusion: "Orbit GmbH", place: "employer", profile: { headline: "VP Sales at Orbit" } },
  ])("hides a lead whose LinkedIn profile has one as its $place", async (row) => {
    await change({ ...NO_TARGETS, exclusions: [row.exclusion] });
    answerLinkedIn({ firstName: "Robin", ...row.profile });
    routeAddress(COMPANY_SEARCH_URL, async () => Response.json({ elements: [] }));
    const { id } = await seedLead(product, onLinkedIn);

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it("makes a lead ready whose bio has it only inside another word, or its words apart", async () => {
    await change({ exclusions: ["art", "job board"] });
    answerBio("Into startups, and my job is to board dogs");
    const { id } = await seedLead(product, onReddit);

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it.each([
    { targets: TARGETS, what: "with targets" },
    { targets: NO_TARGETS, what: "without any" },
  ])("brings a lead back at no cost only once the word is gone, $what", async ({ targets }) => {
    const { id: shown } = await seedLead(product, {
      lead: { status: "ready" },
      person: { headline: RECRUITER },
    });
    await change({ ...targets, exclusions: ["recruiter"] });
    const lookups = answerBio(RECRUITER);
    const { id } = await seedLead(product, onReddit);
    await enrich(id);

    await applyChange();
    await expect(statusOf(shown)).resolves.toBe("ready");
    await expect(statusOf(id)).resolves.toBe("hidden");
    expect(lookedUpAgain()).toEqual([]);

    await change({ exclusions: [] });
    await applyChange();
    expect(lookedUpAgain()).toEqual([id]);
    await enrich(id);
    await expect(statusOf(id)).resolves.toBe("ready");
    expect(lookups).toHaveLength(1);
  });

  it.each<{ expected: LeadStatus; profile: object; status: LeadStatus; what: string }>([
    { status: "ready", expected: "hidden", profile: { headline: RECRUITER }, what: "headline" },
    { status: "ready", expected: "hidden", profile: TECH_RECRUITER, what: "job title" },
    {
      status: "contacted",
      expected: "contacted",
      profile: { headline: RECRUITER },
      what: "headline",
    },
    { status: "new", expected: "new", profile: { headline: RECRUITER }, what: "headline" },
  ])("leaves a $status lead $expected when its $what is read only later", async (row) => {
    await change({ exclusions: ["recruiter"] });
    answerLinkedIn({ firstName: "Robin", ...row.profile });
    const { id } = await seedLead(product, {
      ...onLinkedIn,
      lead: { ...onLinkedIn.lead, status: row.status },
    });

    await deliver({ type: "lead.enrich", leadId: id, factsOnly: true });

    await expect(storedLead(id)).resolves.toMatchObject({
      person: { name: "Robin" },
      status: row.expected,
    });
  });

  it.each<{ answer: () => Response; expected: LeadStatus; what: string }>([
    { answer: refuse, expected: "ready", what: "is refused again" },
    { answer: () => linkedInAnswer(null), expected: "ready", what: "finds no profile" },
    {
      answer: () => linkedInAnswer({ firstName: "Robin", headline: RECRUITER }),
      expected: "hidden",
      what: "finds the same headline",
    },
  ])(
    "leaves a lead $expected whose known headline has a word added after it was ready, when its next lookup $what",
    async (row) => {
      answerFetch(linkedInProfileCall(), refuse);
      const { id } = await seedLead(product, {
        ...onLinkedIn,
        signal: { ...onLinkedIn.signal, authorHeadline: RECRUITER },
      });
      await enrich(id);
      await expect(storedLead(id)).resolves.toMatchObject({
        person: { enrichedAt: null, headline: RECRUITER },
        status: "ready",
      });
      await change({ exclusions: ["recruiter"] });
      await applyChange();
      const lookups = answerFetch(linkedInProfileCall(), row.answer);

      await deliver({ type: "lead.enrich", leadId: id, factsOnly: true });

      expect(lookups).toHaveLength(1);
      await expect(statusOf(id)).resolves.toBe(row.expected);
    },
  );
});

describe("hiding a throwaway or suspended Reddit account on D1 (integration)", () => {
  const POSTED_AT = new Date("2026-11-20T10:00:00.000Z");
  const THIRTY_DAYS_BEFORE = "2026-10-21T10:00:00.000Z";
  const OVER_THIRTY_DAYS_BEFORE = "2026-10-21T09:59:59.000Z";
  const KARMA_UNKNOWN = { comment_karma: null, post_karma: null };
  const THROWAWAY = { ...withKarma(9), created_at: THIRTY_DAYS_BEFORE, is_suspended: false };
  const STORED_THROWAWAY = {
    enrichedAt: new Date(),
    redditJoinedAt: new Date(THIRTY_DAYS_BEFORE),
    redditKarma: 9,
    redditKarmaReadAt: new Date(),
    redditSuspended: false,
  };
  const onReddit = {
    lead: { personKey: REDDIT_URL },
    signal: { authorProfileUrl: REDDIT_URL, postedAt: POSTED_AT },
  } satisfies LeadSeed;
  const readyOnReddit = { ...onReddit, lead: { ...onReddit.lead, status: "ready" } } as const;

  function withKarma(karma: number) {
    return { comment_karma: karma - 1, post_karma: 1 };
  }

  function answerAccount(account: object): Request[] {
    return answerFetch(SCRAPE_URL, () =>
      redditUser({ avatar_url: null, bio: "Fixes bikes", ...account }),
    );
  }

  function answerEmployerSearch(): Request[] {
    const searches: Request[] = [];
    routeAddress(COMPANY_SEARCH_URL, async (request) => {
      searches.push(request);
      return Response.json({ elements: [] });
    });

    return searches;
  }

  async function readAgain(leadId: string): Promise<void> {
    await expect(deliver({ type: "lead.enrich", leadId, factsOnly: true })).resolves.toBe(
      "acknowledged",
    );
  }

  async function postAgain(
    postedAt: Date,
    score: number,
    { campaign = product, companyName }: { campaign?: Subscriber; companyName?: string } = {},
  ): Promise<string> {
    const { campaignId, id: productId, organizationId } = campaign;
    const { id: signalId } = await prisma.signal.create({
      data: {
        ...newSignal(randomUUID(), { authorProfileUrl: REDDIT_URL, companyName, postedAt }),
        source: "reddit",
      },
    });
    await prisma.signalGrade.create({
      data: { campaignId, gradedAt: new Date(), organizationId, productId, score, signalId },
    });
    await createLeads({ campaignId, now: new Date(), productId, signalIds: [signalId] });

    return signalId;
  }

  async function spendReadBudget(): Promise<void> {
    const { monthlyMaxMicros: costMicros, operation } = engineConstants.profileLookups.reddit;
    await prisma.providerUsage.create({
      data: { costMicros, operation, productId: product.id, provider: "context_dev", units: 1 },
    });
  }

  beforeEach(async () => {
    env.CONTEXT_DEV_API_KEY = "context-test-key";
    await change(NO_TARGETS);
  });

  it.each<{ account: object; expected: LeadStatus; lookups: number; what: string }>([
    { account: THROWAWAY, expected: "hidden", lookups: 0, what: "9 karma and 30 days" },
    {
      account: { ...THROWAWAY, ...withKarma(-20) },
      expected: "hidden",
      lookups: 0,
      what: "-20 karma and 30 days",
    },
    {
      account: { ...THROWAWAY, created_at: OVER_THIRTY_DAYS_BEFORE },
      expected: "ready",
      lookups: 1,
      what: "9 karma and over 30 days",
    },
    {
      account: { ...THROWAWAY, ...withKarma(10) },
      expected: "ready",
      lookups: 1,
      what: "10 karma and 30 days",
    },
    {
      account: { ...KARMA_UNKNOWN, created_at: null, is_suspended: true },
      expected: "hidden",
      lookups: 0,
      what: "a suspension",
    },
    {
      account: { ...KARMA_UNKNOWN, created_at: null },
      expected: "ready",
      lookups: 1,
      what: "nothing Reddit says about it",
    },
  ])(
    "makes a lead $expected whose account had $what at the post, with $lookups paid lookups of its employer",
    async ({ account, expected, lookups }) => {
      const profiles = answerAccount(account);
      const searches = answerEmployerSearch();
      const { id } = await seedLead(product, {
        ...onReddit,
        signal: { ...onReddit.signal, companyName: "Orbit" },
      });

      await enrich(id);

      await expect(storedLead(id)).resolves.toMatchObject({
        person: { headline: "Fixes bikes" },
        status: expected,
      });
      expect(profiles).toHaveLength(1);
      expect(searches).toHaveLength(lookups);
      expect(sentJobs).toEqual([]);
    },
  );

  it("pays for neither the account nor its employer when both are known from before", async () => {
    await change(TARGETS);
    const profiles = answerAccount(THROWAWAY);
    const companies = answerCompany();
    const { id } = await seedAtOrbit({
      ...onReddit,
      person: { ...STORED_THROWAWAY, profileUrl: REDDIT_URL },
    });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("hidden");
    expect([...profiles, ...companies]).toEqual([]);
  });

  it("does not bring it back when the targeting changes", async () => {
    answerAccount(THROWAWAY);
    const { id } = await seedLead(product, onReddit);
    await enrich(id);
    await expect(statusOf(id)).resolves.toBe("hidden");

    for (const changed of [TARGETS, { ...NO_TARGETS, exclusions: ["Tern"] }]) {
      await change(changed);
      await applyChange();
    }

    await expect(statusOf(id)).resolves.toBe("hidden");
    expect(lookedUpAgain()).toEqual([]);
  });

  it("keeps a lead somebody already approached", async () => {
    const approached = { ...readyOnReddit.lead, approachedAt: new Date() };
    const { id: shown } = await seedLead(product, { ...readyOnReddit, lead: approached });
    const other = await seedReadySubscriber("other-reader");
    const { id: found } = await seedLead(other, {
      ...onReddit,
      lead: { ...onReddit.lead, approachedAt: new Date() },
    });
    answerAccount(THROWAWAY);

    await readAgain(shown);
    await enrich(found);
    await deliverJobs(sentJobs.splice(0));

    await expect(statusOf(shown)).resolves.toBe("ready");
    await expect(statusOf(found)).resolves.toBe("ready");
  });

  it.each<{ answer: () => Response; expected: LeadStatus; what: string }>([
    { answer: () => redditUser(THROWAWAY), expected: "hidden", what: "shows a throwaway" },
    {
      answer: () => redditUser({ ...THROWAWAY, ...withKarma(10) }),
      expected: "ready",
      what: "shows enough karma",
    },
    {
      answer: () => Response.json({ parsed: { success: false, error_code: "NOT_FOUND" } }),
      expected: "ready",
      what: "finds no account",
    },
    {
      answer: () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }),
      expected: "ready",
      what: "is refused",
    },
  ])(
    "leaves a ready lead $expected with all its data when a second read of the account $what",
    async ({ answer, expected }) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      answerFetch(SCRAPE_URL, answer);
      const kept = {
        avatarUrl: "https://cdn.huglead.com/people/robin.jpg",
        email: "robin@orbit.example",
        headline: "Fixes bikes",
        name: "Robin",
      };
      const messages = { reply: written("Hi Robin") };
      const lead = await seedLead(product, {
        ...readyOnReddit,
        lead: { ...readyOnReddit.lead, messages },
        person: { ...kept, enrichedAt: null, profileUrl: REDDIT_URL },
      });
      const { id, topScore, topSignalId } = lead;

      await readAgain(id);

      await expect(storedLead(id)).resolves.toMatchObject({
        messages,
        person: kept,
        status: expected,
        topScore,
        topSignalId,
      });
    },
  );

  it("hides the ready leads of everybody who found the account once it is read for one of them", async () => {
    const { id: own } = await seedLead(product, {
      ...readyOnReddit,
      person: { enrichedAt: null, profileUrl: REDDIT_URL },
    });
    const { id: others } = await seedLead(await seedReadySubscriber("other-reader"), readyOnReddit);
    const profiles = answerAccount(THROWAWAY);

    await readAgain(own);
    await expect(statusOf(own)).resolves.toBe("hidden");
    await deliverJobs(sentJobs.splice(0));

    await expect(statusOf(others)).resolves.toBe("hidden");
    expect(profiles).toHaveLength(1);
  });

  it("hides a rejected lead that is taken back after its account was suspended", async () => {
    const { id } = await seedLead(product, {
      ...readyOnReddit,
      lead: { ...readyOnReddit.lead, messages: { reply: written("Hi Robin") } },
      person: { enrichedAt: POSTED_AT, profileUrl: REDDIT_URL },
    });
    await recordOutcome(product.organizationId, { leadId: id, outcome: "rejected" });
    await prisma.person.update({
      data: { enrichedAt: new Date(), redditSuspended: true },
      where: { profileUrl: REDDIT_URL },
    });

    await undoOutcome(product.organizationId, id, "rejected");
    await expect(statusOf(id)).resolves.toBe("ready");
    await deliverJobs(sentJobs.splice(0));

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it.each(["new", "ready"] as const)(
    "moves a %s lead to the campaign with a post from when the account was older",
    async (status) => {
      const { id } = await seedLead(product, {
        ...onReddit,
        lead: { ...onReddit.lead, status },
        person: { ...STORED_THROWAWAY, profileUrl: REDDIT_URL },
      });
      const { campaignId, id: productId, organizationId } = await addCampaign(product);
      const { id: laterPost } = await prisma.signal.create({
        data: {
          ...newSignal(randomUUID(), { authorProfileUrl: REDDIT_URL }),
          postedAt: new Date(POSTED_AT.getTime() + time.ONE_DAY),
          source: "reddit",
        },
      });
      await prisma.signalGrade.create({
        data: {
          campaignId,
          leadId: id,
          organizationId,
          productId,
          score: 70,
          signalId: laterPost,
        },
      });

      await (status === "new" ? enrich(id) : readAgain(id));

      await expect(storedLead(id)).resolves.toMatchObject({
        campaignId,
        status: "ready",
        topSignalId: laterPost,
      });
    },
  );

  describe("whose author posts again", () => {
    const WHEN_OLDER = new Date(POSTED_AT.getTime() + time.ONE_DAY);
    const WHEN_STILL_NEW = new Date(POSTED_AT.getTime() - time.ONE_DAY);

    it.each<{ score: number; what: string }>([
      { score: 95, what: "higher" },
      { score: 72, what: "lower" },
    ])(
      "comes back for a post from when the account was older that scores $what",
      async ({ score }) => {
        const profiles = answerAccount(THROWAWAY);
        const { id } = await seedLead(product, onReddit);
        await enrich(id);
        await expect(statusOf(id)).resolves.toBe("hidden");

        const topSignalId = await postAgain(WHEN_OLDER, score);

        expect(lookedUpAgain()).toEqual([id]);
        await deliverJobs(sentJobs.splice(0));
        await expect(storedLead(id)).resolves.toMatchObject({
          status: "ready",
          topScore: score,
          topSignalId,
        });
        expect(profiles).toHaveLength(1);
      },
    );

    it("comes back also when the account has enough karma by then", async () => {
      const { id } = await seedLead(product, {
        ...onReddit,
        lead: { ...onReddit.lead, status: "hidden" },
        person: { ...STORED_THROWAWAY, profileUrl: REDDIT_URL, redditKarma: 800 },
      });

      await postAgain(WHEN_OLDER, 72);
      await deliverJobs(sentJobs.splice(0));

      await expect(statusOf(id)).resolves.toBe("ready");
    });

    it("is shown with that post when it was not looked up before", async () => {
      answerAccount(THROWAWAY);
      const { id } = await seedLead(product, onReddit);
      const topSignalId = await postAgain(WHEN_OLDER, 72);

      await enrich(id);

      await expect(storedLead(id)).resolves.toMatchObject({
        status: "ready",
        topScore: 72,
        topSignalId,
      });
    });

    it("is shown with that post, without the draft for the first, when its account is read late", async () => {
      answerAccount(THROWAWAY);
      const { id } = await seedLead(product, {
        ...readyOnReddit,
        lead: { ...readyOnReddit.lead, channel: "reply", messages: { reply: written("Hi Robin") } },
      });
      const topSignalId = await postAgain(WHEN_OLDER, 72);

      await readAgain(id);

      await expect(storedLead(id)).resolves.toMatchObject({
        channel: null,
        messages: {},
        status: "ready",
        topSignalId,
      });
    });

    it("comes back with that post when a change of the targeting lets it", async () => {
      await change({ targetLocations: ["Germany"] });
      const { id } = await seedLead(product, {
        ...onReddit,
        person: { ...STORED_THROWAWAY, location: "Lyon, France", profileUrl: REDDIT_URL },
      });
      const topSignalId = await postAgain(WHEN_OLDER, 72);
      await enrich(id);
      await expect(statusOf(id)).resolves.toBe("hidden");
      sentJobs.length = 0;

      await change({ targetLocations: ["France"] });
      await applyChange();
      await deliverJobs(sentJobs.splice(0));

      await expect(storedLead(id)).resolves.toMatchObject({ status: "ready", topSignalId });
    });

    it.each<{
      again?: Date;
      lead?: LeadSeed["lead"];
      person?: LeadSeed["person"];
      signal?: LeadSeed["signal"];
      targets?: ProductChange;
      what: string;
    }>([
      { what: "the account was still new", again: WHEN_STILL_NEW },
      { what: "the account is suspended", person: { redditSuspended: true } },
      { what: "the founder rejected it", lead: { status: "rejected" } },
      {
        what: "the account was older at the first post too",
        person: { redditJoinedAt: new Date(OVER_THIRTY_DAYS_BEFORE) },
      },
      {
        what: "the first post names an excluded company",
        signal: { companyName: "Tern" },
        targets: { exclusions: ["Tern"] },
      },
      {
        what: "the person is in another country",
        person: { location: "Lyon, France" },
        targets: { targetLocations: ["Germany"] },
      },
      {
        what: "the person works at an excluded company",
        person: { company: "Tern" },
        targets: { exclusions: ["Tern"] },
      },
    ])("does not come back when $what", async ({ again = WHEN_OLDER, targets, ...seed }) => {
      await change(targets ?? {});
      const { id, status } = await seedLead(product, {
        lead: { ...onReddit.lead, status: "hidden", ...seed.lead },
        person: { ...STORED_THROWAWAY, profileUrl: REDDIT_URL, ...seed.person },
        signal: { ...onReddit.signal, ...seed.signal },
      });

      await postAgain(again, 95);

      await expect(statusOf(id)).resolves.toBe(status);
      expect(lookedUpAgain()).toEqual([]);
    });
  });

  describe("whose account was read before the post", () => {
    const READ_BEFORE = new Date(POSTED_AT.getTime() - time.ONE_DAY);
    const OUTDATED = {
      ...STORED_THROWAWAY,
      enrichedAt: READ_BEFORE,
      profileUrl: REDDIT_URL,
      redditKarmaReadAt: READ_BEFORE,
    };

    async function enrichTwice(id: string): Promise<void> {
      await enrich(id);
      await prisma.lead.update({ data: { status: "new" }, where: { id } });
      await enrich(id);
    }

    it.each<{ account: object; expected: LeadStatus; what: string }>([
      { account: { ...THROWAWAY, ...withKarma(800) }, expected: "ready", what: "800 karma" },
      { account: THROWAWAY, expected: "hidden", what: "9 karma" },
      {
        account: { ...THROWAWAY, ...KARMA_UNKNOWN },
        expected: "ready",
        what: "no karma",
      },
    ])("makes it $expected when one more read shows $what", async ({ account, expected }) => {
      const profiles = answerAccount(account);
      const { id } = await seedLead(product, { ...onReddit, person: OUTDATED });

      await enrichTwice(id);

      await expect(statusOf(id)).resolves.toBe(expected);
      expect(profiles).toHaveLength(1);
    });

    it.each<{ answer: () => Response; what: string }>([
      {
        answer: () => Response.json({ parsed: { success: false, error_code: "NOT_FOUND" } }),
        what: "finds no account",
      },
      {
        answer: () =>
          new Response(null, {
            headers: { "X-Credits-Used": "1" },
            status: httpStatus.BAD_REQUEST,
          }),
        what: "fails after it was paid for",
      },
    ])("keeps it, and asks no more, when that read $what", async ({ answer }) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const profiles = answerFetch(SCRAPE_URL, answer);
      const { id } = await seedLead(product, { ...onReddit, person: OUTDATED });

      await enrichTwice(id);

      await expect(statusOf(id)).resolves.toBe("ready");
      expect(profiles).toHaveLength(1);
    });

    it("keeps it, and asks nothing, when the month's money for reads is spent", async () => {
      await spendReadBudget();
      const profiles = answerAccount(THROWAWAY);
      const { id } = await seedLead(product, { ...onReddit, person: OUTDATED });

      await enrichTwice(id);

      await expect(statusOf(id)).resolves.toBe("ready");
      expect(profiles).toEqual([]);
    });

    it("reads it no more than twice a week, whoever finds it", async () => {
      const profiles = answerAccount({ ...THROWAWAY, ...KARMA_UNKNOWN });
      const statuses: LeadStatus[] = [];
      await prisma.person.create({ data: OUTDATED });

      for (const reader of ["first", "second", "third"]) {
        const { id } = await seedLead(await seedReadySubscriber(`${reader}-reader`), onReddit);
        await prisma.person.updateMany({ data: { enrichedAt: READ_BEFORE } });
        await enrich(id);
        statuses.push(await statusOf(id));
      }

      expect(statuses).toEqual(["ready", "ready", "ready"]);
      expect(profiles).toHaveLength(2);
    });

    it.each<Pick<LeadSeed, "person" | "signal"> & { expected: LeadStatus; what: string }>([
      { expected: "hidden", person: { redditSuspended: true }, what: "it was suspended" },
      { expected: "ready", person: { redditKarma: 10 }, what: "it had enough karma" },
      {
        expected: "ready",
        person: { redditJoinedAt: new Date(OVER_THIRTY_DAYS_BEFORE) },
        what: "it was older at the post",
      },
      { expected: "ready", signal: null, what: "its post is gone" },
    ])("makes it $expected without another read when $what", async ({ expected, ...seed }) => {
      const profiles = answerAccount(THROWAWAY);
      const { id } = await seedLead(product, {
        ...onReddit,
        ...seed,
        person: { ...OUTDATED, ...seed.person },
      });

      await enrich(id);

      await expect(statusOf(id)).resolves.toBe(expected);
      expect(profiles).toEqual([]);
    });

    describe("but after an earlier post that hid the lead", () => {
      async function seedHiddenBefore(): Promise<string> {
        const { id } = await seedLead(product, {
          ...onReddit,
          lead: { ...onReddit.lead, status: "hidden" },
          person: OUTDATED,
          signal: { ...onReddit.signal, postedAt: READ_BEFORE },
        });

        return id;
      }

      it.each<{ expected: LeadStatus; karma: number }>([
        { expected: "ready", karma: 800 },
        { expected: "hidden", karma: 9 },
      ])("is $expected when it has $karma karma by now", async ({ expected, karma }) => {
        const profiles = answerAccount({ ...THROWAWAY, ...withKarma(karma) });
        const id = await seedHiddenBefore();

        await postAgain(POSTED_AT, 72);
        await deliverJobs(sentJobs.splice(0));

        await expect(statusOf(id)).resolves.toBe(expected);
        expect(profiles).toHaveLength(1);
      });

      it.each([72, 95])(
        "stays hidden, and pays for no employer, when the account cannot be read again, for a post with score %i",
        async (score) => {
          await spendReadBudget();
          const searches = answerEmployerSearch();
          const id = await seedHiddenBefore();

          await postAgain(POSTED_AT, score, { companyName: "Orbit" });
          await deliverJobs(sentJobs.splice(0));

          await expect(statusOf(id)).resolves.toBe("hidden");
          expect(searches).toEqual([]);
        },
      );

      it.each<{ again: () => void | Promise<void>; what: string }>([
        { again: spendReadBudget, what: "cannot be read again" },
        {
          again: () => {
            answerFetch(SCRAPE_URL, () =>
              Response.json({ parsed: { success: false, error_code: "NOT_FOUND" } }),
            );
          },
          what: "is not found any more",
        },
      ])(
        "stays hidden, and pays for no employer, when another campaign finds the new post and the account $what",
        async ({ again }) => {
          await again();
          const searches = answerEmployerSearch();
          const id = await seedHiddenBefore();
          const campaign = await addCampaign(product);

          await postAgain(POSTED_AT, 95, { campaign, companyName: "Orbit" });
          expect(lookedUpAgain()).toEqual([id]);
          await deliverJobs(sentJobs.splice(0));
          await expect(statusOf(id)).resolves.toBe("hidden");
          const { campaignId, id: productId } = campaign;
          await deliver({ ...NOTHING_CHANGED, campaignId, productId });

          await expect(statusOf(id)).resolves.toBe("hidden");
          expect(lookedUpAgain()).toEqual([]);
          expect(searches).toEqual([]);
        },
      );

      it("is hidden when it was ready and the earlier post is found late", async () => {
        await spendReadBudget();
        const { id } = await seedLead(product, { ...readyOnReddit, person: OUTDATED });
        await postAgain(READ_BEFORE, 72);

        await readAgain(id);

        await expect(statusOf(id)).resolves.toBe("hidden");
      });

      it.each<{ account: object; postedAt: Date; what: string }>([
        {
          account: { ...THROWAWAY, ...withKarma(800) },
          postedAt: POSTED_AT,
          what: "it has enough karma by now",
        },
        {
          account: THROWAWAY,
          postedAt: new Date(POSTED_AT.getTime() + time.ONE_DAY),
          what: "the account was older at the new post",
        },
      ])(
        "is ready in another campaign that finds the new post when $what",
        async ({ account, postedAt }) => {
          answerAccount(account);
          const id = await seedHiddenBefore();
          const campaign = await addCampaign(product);

          const topSignalId = await postAgain(postedAt, 95, { campaign });
          await deliverJobs(sentJobs.splice(0));

          await expect(storedLead(id)).resolves.toMatchObject({
            campaignId: campaign.campaignId,
            status: "ready",
            topSignalId,
          });
        },
      );
    });
  });

  it("is shown in a preview only until its account is read", async () => {
    const unpaid = await seedUnpaid({ ...NO_TARGETS, previewEndsAt: previewTimes.searching() });
    const profiles = answerAccount(THROWAWAY);
    const { id } = await seedLead(unpaid, onReddit);

    await enrich(id);

    await expect(storedLead(id)).resolves.toMatchObject({
      lookupEndedAt: expect.any(Date),
      status: "hidden",
    });
    expect(profiles).toHaveLength(1);
  });
});

describe("hiding who works at an excluded company on D1 (integration)", () => {
  const PAGE = "https://linkedin.com/company/orbit-labs";
  const AT_ORBIT = { companyName: "Orbit Labs", position: "VP Sales" };
  const AT_PAGE = { ...AT_ORBIT, companyLinkedinUrl: PAGE };
  const HEADLINE = "VP Sales at Orbit Labs";
  const PAST_JOB = "VP Sales at Tern, ex-Orbit Labs";
  const LONG_AGO = new Date(Date.now() - 4 * time.THIRTY_DAYS);

  function profileAt(...currentPosition: object[]) {
    return { currentPosition, firstName: "Robin" };
  }

  async function storeOrbit(): Promise<string> {
    const { id } = await prisma.company.create({
      data: { domain: DOMAIN, enrichedAt: new Date(), linkedinUrl: PAGE, name: "Orbit Labs" },
    });
    return id;
  }

  async function readLater(leadId: string): Promise<void> {
    await expect(deliver({ type: "lead.enrich", leadId, factsOnly: true })).resolves.toBe(
      "acknowledged",
    );
  }

  async function deliverQueued(): Promise<void> {
    await deliverJobs(sentJobs.splice(0));
  }

  beforeEach(async () => {
    await change({ ...NO_TARGETS, exclusions: ["Orbit Labs"] });
    routeAddress(COMPANY_SEARCH_URL, async () => Response.json({ elements: [] }));
  });

  it.each<{ company?: object; exclusion: string; person?: LeadSeed["person"]; what: string }>([
    { what: "company name", exclusion: "orbit labs" },
    { what: "company website", exclusion: `https://${DOMAIN}` },
    {
      what: "stated name, not the company's",
      company: { name: "Orbit" },
      exclusion: "Orbit Germany",
      person: { company: "Orbit Germany" },
    },
    {
      what: "stated name, as the company has none",
      company: { domain: "other.example" },
      exclusion: "Orbit",
    },
    {
      what: "stated name, with no company stored",
      exclusion: "Orbit",
      person: { companyId: null },
    },
  ])("hides a lead without any targets by its $what", async ({ company, exclusion, person }) => {
    await change({ exclusions: [exclusion] });
    answerCompany(company);
    const { id } = await seedAtOrbit({ person });

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(storedLead(id)).resolves.toMatchObject({ messages: {}, status: "hidden" });
    await expect(repositories.leadEvent.listByLeadId(id)).resolves.toEqual([]);
  });

  it.each<{ other: Partial<Prisma.CompanyUncheckedCreateInput>; what: string }>([
    { other: {}, what: "a stored company nobody looked up" },
    {
      other: { enrichedAt: LONG_AGO, linkedinUrl: `${PAGE}-hq`, name: "Orbit" },
      what: "a stored company with another LinkedIn page",
    },
  ])("hides a lead by the website its lookup finds, also when $what has it", async ({ other }) => {
    await change({ exclusions: [DOMAIN] });
    answerCompany({ linkedin_url: PAGE });
    await prisma.company.create({ data: { domain: DOMAIN, ...other } });
    const { id: companyId } = await repositories.company.findOrCreate({ linkedinUrl: PAGE });
    const { id } = await seedAtOrbit({ person: { companyId } });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it.each<{ exclusions: string[]; expected: LeadStatus }>([
    { exclusions: [], expected: "ready" },
    { exclusions: ["Orbit Labs"], expected: "hidden" },
  ])("pays for one profile and one company with the exclusions $exclusions", async (row) => {
    await change({ exclusions: row.exclusions });
    const profiles = answerLinkedIn(profileAt({ ...AT_ORBIT, companyLinkedinUrl: PAGE }));
    const companies = answerCompany({ domain: null, linkedin_url: PAGE });
    const { id } = await seedLead(product, onLinkedIn);

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe(row.expected);
    expect([profiles.length, companies.length]).toEqual([1, 1]);
  });

  it.each<{ changed: ProductChange; expected: LeadStatus; lead: LeadSeed["lead"]; what: string }>([
    { changed: {}, expected: "hidden", lead: { status: "ready" }, what: "without targets" },
    { changed: TARGETS, expected: "hidden", lead: { status: "ready" }, what: "with targets" },
    {
      changed: { exclusions: [`https://${DOMAIN}`] },
      expected: "hidden",
      lead: { status: "ready" },
      what: "by the website of its company",
    },
    {
      changed: {},
      expected: "ready",
      lead: { approachedAt: new Date(), status: "ready" },
      what: "whom somebody approached",
    },
    {
      changed: {},
      expected: "contacted",
      lead: { status: "contacted" },
      what: "who was contacted",
    },
  ])("leaves a lead $expected $what when the profile names it only later", async (row) => {
    await change(row.changed);
    await storeOrbit();
    answerLinkedIn(profileAt(AT_PAGE));
    const { id } = await seedLead(product, {
      ...onLinkedIn,
      lead: { ...onLinkedIn.lead, ...row.lead },
    });

    await readLater(id);

    await expect(storedLead(id)).resolves.toMatchObject({
      person: { company: "Orbit Labs" },
      status: row.expected,
    });
  });

  it("hides a ready lead also when its own late read fails right after the profile is stored", async () => {
    await storeOrbit();
    const profiles = answerLinkedIn(profileAt(AT_PAGE));
    const { id } = await seedLead(product, {
      ...onLinkedIn,
      lead: { ...onLinkedIn.lead, status: "ready" },
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repositories.lead, "hideUnlessApproached").mockRejectedValueOnce(
      new Error("Database is down"),
    );

    await expect(
      deliver({ type: "lead.enrich", leadId: id, factsOnly: true }),
    ).resolves.toMatchObject({ retryAfterSeconds: expect.any(Number) });
    await readLater(id);
    await deliverQueued();

    await expect(statusOf(id)).resolves.toBe("hidden");
    expect(profiles).toHaveLength(1);
  });

  const READS_WITHOUT_A_PROFILE: Array<{
    read: (leadId: string) => Promise<unknown>;
    what: string;
  }> = [
    {
      read: async (id) => {
        answerFetch(
          linkedInProfileCall(),
          () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }),
        );
        await readLater(id);
      },
      what: "its late read fails",
    },
    {
      read: async (id) => {
        answerLinkedIn(null);
        await readLater(id);
      },
      what: "its late read finds nobody",
    },
  ];

  it.each(
    READS_WITHOUT_A_PROFILE.flatMap((row) => [
      { ...row, storedAgoMs: engineConstants.personRefreshMs + time.ONE_DAY, when: "long ago" },
      { ...row, storedAgoMs: time.ONE_DAY, when: "lately" },
    ]),
  )(
    "hides a ready lead whose profile somebody stored $when at an excluded company, also when $what",
    async ({ read, storedAgoMs }) => {
      const createdAt = new Date(Date.now() - storedAgoMs);
      await prisma.person.create({
        data: { company: "Orbit Labs", createdAt, profileUrl: LINKEDIN_URL },
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { id } = await seedLead(product, {
        ...onLinkedIn,
        lead: { ...onLinkedIn.lead, status: "ready" },
      });

      await read(id);
      await deliverQueued();

      await expect(storedLead(id)).resolves.toMatchObject({
        person: { company: "Orbit Labs" },
        status: "hidden",
      });
    },
  );

  it.each([
    ...READS_WITHOUT_A_PROFILE,
    {
      read: async (id: string) => ensurePerson(await storedLead(id), LINKEDIN_URL),
      what: "the person is stored for a search of their email",
    },
  ])("leaves a ready lead alone for words of its own post when $what", async ({ read }) => {
    const headline = `${RECRUITER}, ex-Orbit Labs`;
    await change({ exclusions: [] });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { id } = await seedLead(product, {
      lead: { ...onLinkedIn.lead, status: "ready" },
      signal: { ...onLinkedIn.signal, authorHeadline: headline },
    });
    await change({ exclusions: ["Orbit Labs", "recruiter", "Tern"] });

    await read(id);
    await deliverQueued();

    await expect(storedLead(id)).resolves.toMatchObject({ person: { headline }, status: "ready" });
  });

  it("hides a ready lead once the grading of another customer names the company of its post", async () => {
    const { id, topSignal } = await seedLead(product, { lead: { status: "ready" } });
    assert(topSignal !== null);

    await nameCompany(topSignal, "Orbit Labs", async () => null);
    await expect(statusOf(id)).resolves.toBe("ready");
    await deliverQueued();

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it.each<{
    expected: LeadStatus;
    person?: LeadSeed["person"];
    profile: object;
    signal?: LeadSeed["signal"];
    what: string;
  }>([
    {
      expected: "ready",
      person: { company: "Orbit Labs", enrichedAt: null, profileUrl: LINKEDIN_URL },
      profile: { ...profileAt(AT_PAGE), headline: HEADLINE },
      what: "says what it said at an earlier read",
    },
    {
      expected: "ready",
      profile: profileAt(),
      signal: { companyName: "Orbit Labs" },
      what: "names no employer",
    },
    {
      expected: "ready",
      profile: profileAt(),
      signal: { companyDomain: DOMAIN },
      what: "names no employer, and the post only a website",
    },
    {
      expected: "ready",
      profile: profileAt(AT_ORBIT),
      signal: { companyName: "Orbit Labs" },
      what: "only repeats the name in the post",
    },
    {
      expected: "ready",
      profile: profileAt(AT_PAGE),
      signal: { companyName: "Orbit Labs" },
      what: "finds the page of the company",
    },
    {
      expected: "ready",
      profile: { ...profileAt(AT_PAGE), headline: HEADLINE },
      signal: { authorHeadline: HEADLINE },
      what: "only repeats the headline of the post",
    },
    {
      expected: "ready",
      profile: profileAt(),
      signal: { authorHeadline: `${HEADLINE} | Speaker` },
      what: "has no headline, and the post one that names it",
    },
  ])(
    "leaves a ready lead $expected whose company is excluded later, when its profile $what",
    async ({ expected, person, profile, signal }) => {
      await change({ exclusions: [] });
      await storeOrbit();
      answerLinkedIn(profile);
      const { id } = await seedLead(product, {
        lead: { ...onLinkedIn.lead, status: "ready" },
        person,
        signal: { ...onLinkedIn.signal, ...signal },
      });
      await change({ exclusions: ["Orbit Labs"] });
      await applyChange();
      await expect(statusOf(id)).resolves.toBe("ready");

      await readLater(id);

      await expect(storedLead(id)).resolves.toMatchObject({
        person: { name: "Robin" },
        status: expected,
      });
    },
  );

  it.each([
    { paid: 0, readAt: new Date(), when: "a moment ago" },
    { paid: 0, readAt: LONG_AGO, when: "months ago" },
    { paid: 1, readAt: null, when: "never" },
  ])(
    "brings a lead back for $paid profile lookups once the company is off the list, when its person was read $when",
    async ({ paid, readAt }) => {
      const profiles = answerLinkedIn(profileAt(AT_ORBIT));
      answerCompany();
      const { id, person } = await seedAtOrbit({
        ...onLinkedIn,
        lead: { ...onLinkedIn.lead, status: "hidden" },
        person: { company: "Orbit Labs", enrichedAt: readAt, profileUrl: LINKEDIN_URL },
      });
      const claimKey = `engine:company:${String(person?.companyId)}`;
      await claimOnce(claimKey, time.ONE_DAY);

      await change({ exclusions: ["Tern"] });
      await applyChange();
      expect(lookedUpAgain()).toEqual([id]);
      await deliverQueued();
      await expect(statusOf(id)).resolves.toBe("new");
      await releaseClaim(claimKey);
      await deliverQueued();

      await expect(statusOf(id)).resolves.toBe("ready");
      expect(profiles).toHaveLength(paid);
    },
  );

  it.each([
    { found: [], through: "a check of their own links", contactFromSite: "robin.example" },
    { found: ["id"], through: "a search of the founder", contactFromSite: null },
  ])(
    "looks a hidden lead up again when other exclusions change, unless $through found an account at the company",
    async ({ contactFromSite, found }) => {
      const { id: contactPersonId } = await prisma.person.create({
        data: { headline: HEADLINE, profileUrl: "https://x.com/robin_orbit" },
      });
      const { id } = await seedLead(product, {
        lead: { contactFromSite, contactPersonId, status: "hidden" },
      });

      await change({ exclusions: ["Orbit Labs", "Tern"] });
      await applyChange();

      expect(lookedUpAgain()).toEqual(found.map(() => id));
    },
  );

  describe("when another lead's job looks its company up", () => {
    async function lookUpOrbit(answer: object = {}): Promise<void> {
      const lookups = answerCompany({ linkedin_url: PAGE, ...answer });
      const { id } = await seedAtOrbit();
      await enrich(id);
      expect(lookups).toHaveLength(1);
      await expect(statusOf(id)).resolves.toBe("hidden");
    }

    async function seedKnownBy({ lead, ...seed }: LeadSeed): Promise<string> {
      const { id } = await seedLead(product, { ...seed, lead: { ...lead, status: "ready" } });
      return id;
    }

    async function seedStaff(company: Prisma.CompanyUncheckedCreateInput, person = {}) {
      const { id: companyId } = await prisma.company.create({ data: company });
      return seedKnownBy({
        person: { company: "Orbit", companyId, enrichedAt: new Date(), ...person },
      });
    }

    it.each<{ exclusion?: string; seed: () => Promise<string>; what: string }>([
      { seed: async () => seedStaff({ domain: DOMAIN }), what: "its person works at, by name" },
      {
        exclusion: `https://${DOMAIN}`,
        seed: async () => seedStaff({ linkedinUrl: PAGE }),
        what: "its person works at, by the website, found by the page",
      },
      {
        seed: async () =>
          seedKnownBy({
            signal: {
              companyDomain: `https://www.${DOMAIN}/`,
              companyName: "Orbit",
              kind: "job_change",
            },
          }),
        what: "its person just joined",
      },
      {
        exclusion: DOMAIN,
        seed: async () =>
          seedKnownBy({
            signal: {
              kind: "hiring",
              parentUrl: "https://www.linkedin.com/company/Orbit-Labs/",
              source: "linkedin",
            },
          }),
        what: "its post hires for",
      },
      {
        seed: async () => seedKnownBy({ lead: { personKey: PAGE }, signal: null }),
        what: "it is itself",
      },
    ])("hides a ready lead at the company that $what", async ({ exclusion, seed }) => {
      await change({ exclusions: [exclusion ?? "Orbit Labs"] });
      const waitingId = await seed();

      await lookUpOrbit();
      const queued = sentJobs.filter((job) => job.type !== "lead.draft");
      expect(queued.map((job) => "leadId" in job && job.leadId)).toEqual([waitingId]);
      expect(queued.map((job) => jobDelays.get(job))).toEqual([60]);
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("hidden");
    });

    it.each<{ person: LeadSeed["person"]; what: string }>([
      { person: { company: "Orbit Labs" }, what: "its profile already named" },
      {
        person: { company: "Orbit Labs", headline: RECRUITER },
        what: "its profile already named, beside an excluded word",
      },
      { person: { foundCompanyId: null }, what: "is only guessed to be its own" },
    ])("leaves a lead ready whose company is excluded later, and $what", async ({ person }) => {
      await change({ exclusions: [] });
      const waitingId = await seedStaff({ domain: DOMAIN }, person);
      await change({ exclusions: ["Orbit Labs", "recruiter"] });

      await lookUpOrbit();
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("ready");
    });

    it("leaves a lead ready at another company, whose page that lookup answers", async () => {
      await change({ exclusions: [DOMAIN] });
      const waitingId = await seedStaff(
        { enrichedAt: LONG_AGO, linkedinUrl: PAGE, name: "Atlas" },
        { company: "Atlas" },
      );

      await lookUpOrbit();
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("ready");
    });

    it("hides who works at the page that a search by name gives its first name", async () => {
      const waitingId = await seedStaff({ enrichedAt: LONG_AGO, linkedinUrl: PAGE });
      routeAddress(COMPANY_SEARCH_URL, async () =>
        Response.json({ elements: [{ name: "Orbit Labs", universalName: "orbit-labs" }] }),
      );
      const { id } = await seedLead(product, {
        person: { company: "Orbit Labs Inc.", enrichedAt: new Date() },
      });

      await enrich(id);
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("hidden");
    });
  });

  describe("when the founder takes back what they did with a ready lead", () => {
    async function seedDone(seed: LeadSeed): Promise<string> {
      const { id } = await seedAtOrbit({
        ...seed,
        lead: { messages: { direct: written("Hi Robin") }, status: "ready", ...seed.lead },
        person: { enrichedAt: LONG_AGO, ...seed.person },
      });
      await recordOutcome(product.organizationId, { leadId: id, outcome: "rejected" });
      return id;
    }

    async function lookedUp(): Promise<void> {
      await prisma.company.updateMany({ data: { enrichedAt: later(), name: "Orbit Labs" } });
    }

    function later(): Date {
      return new Date(Date.now() + time.ONE_SECOND);
    }

    async function proveAccount(id: string): Promise<void> {
      const { id: contactPersonId } = await prisma.person.create({
        data: { headline: "CTO at Orbit Labs", profileUrl: "https://x.com/robin_orbit" },
      });
      const data = { contactFromSite: "robin.example", contactPersonId, linksCheckedAt: later() };
      await prisma.lead.update({ where: { id }, data });
    }

    it.each<{
      expected: LeadStatus;
      learn: (leadId: string) => Promise<unknown>;
      person?: LeadSeed["person"];
      signal?: LeadSeed["signal"];
      what: string;
    }>([
      {
        expected: "ready",
        learn: async () =>
          prisma.person.updateMany({ data: { enrichedAt: later(), headline: RECRUITER } }),
        person: { company: null, companyId: null, enrichedAt: null },
        signal: { authorHeadline: RECRUITER },
        what: "nobody was found, and a word of its own post was stored",
      },
      {
        expected: "ready",
        learn: async () => undefined,
        person: { company: "Orbit Labs" },
        what: "nothing was read",
      },
      {
        expected: "ready",
        learn: lookedUp,
        person: { company: "Orbit Labs" },
        what: "a company lookup repeated its name",
      },
      { expected: "hidden", learn: lookedUp, what: "a company lookup named it" },
      { expected: "hidden", learn: proveAccount, what: "a check of their links named it" },
      {
        expected: "hidden",
        learn: async () => prisma.person.updateMany({ data: { company: "Orbit Labs" } }),
        person: { companyId: null, enrichedAt: null },
        what: "a post named it, as nobody could read the profile",
      },
    ])("leaves it $expected when meanwhile $what", async ({ expected, learn, person, signal }) => {
      await change({ exclusions: [] });
      const id = await seedDone({ person, signal });
      await change({ exclusions: ["Orbit Labs", "recruiter"] });
      await learn(id);

      await undoOutcome(product.organizationId, id, "rejected");
      await expect(statusOf(id)).resolves.toBe("ready");
      await deliverQueued();

      await expect(statusOf(id)).resolves.toBe(expected);
    });
  });

  describe("of two customers who found the same person", () => {
    const refused = () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED });
    const noProfile = () => linkedInAnswer(null);

    async function seedBoth(firstAnswer: () => Response) {
      const other = await seedReadySubscriber("other-reader");
      await storeOrbit();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      answerFetch(linkedInProfileCall(), firstAnswer);
      const waiting = await seedLead(product, onLinkedIn);
      await enrich(waiting.id);
      await expect(statusOf(waiting.id)).resolves.toBe("ready");
      await prisma.person.updateMany({
        data: { enrichedAt: new Date(Date.now() - 4 * time.THIRTY_DAYS) },
        where: { enrichedAt: { not: null } },
      });
      const reader = await seedLead(other, onLinkedIn);

      return { readerId: reader.id, waitingId: waiting.id };
    }

    function answerProfile(profile: object = {}, whenAsked?: () => Promise<void>): Request[] {
      const requests: Request[] = [];

      routeFetch(linkedInProfileCall(), async (request) => {
        requests.push(request);
        await whenAsked?.();
        return linkedInAnswer({ ...profileAt(AT_PAGE), headline: HEADLINE, ...profile });
      });

      return requests;
    }

    it.each([
      { firstAnswer: refused, isAtOnce: true, what: "asks at the same moment" },
      { firstAnswer: refused, isAtOnce: false, what: "was refused the profile before" },
      { firstAnswer: noProfile, isAtOnce: false, what: "got no profile months ago" },
    ])("hides the ready lead of the one that $what, at no cost", async (row) => {
      const { readerId, waitingId } = await seedBoth(row.firstAnswer);
      const requests = answerProfile({}, async () =>
        row.isAtOnce ? readLater(waitingId) : undefined,
      );

      await enrich(readerId);
      await expect(statusOf(waitingId)).resolves.toBe("ready");
      const queued = sentJobs.splice(0);
      expect(queued.map((job) => jobDelays.get(job))).toEqual([60]);
      await deliverJobs(queued);

      await expect(statusOf(readerId)).resolves.toBe("ready");
      await expect(statusOf(waitingId)).resolves.toBe("hidden");
      expect(requests).toHaveLength(1);
      expect(sentJobs).toEqual([]);
    });

    it("hides the ready lead of the one that asks at the same moment, when somebody stored the person there lately", async () => {
      const other = await seedReadySubscriber("other-reader");
      await storeOrbit();
      await prisma.person.create({ data: { company: "Orbit Labs", profileUrl: LINKEDIN_URL } });
      const { id: waitingId } = await seedLead(product, {
        ...onLinkedIn,
        lead: { ...onLinkedIn.lead, status: "ready" },
      });
      const { id: readerId } = await seedLead(other, onLinkedIn);
      const requests = answerProfile({}, async () => readLater(waitingId));

      await enrich(readerId);
      await expect(storedLead(waitingId)).resolves.toMatchObject({
        person: { company: "Orbit Labs" },
        status: "ready",
      });
      await deliverQueued();

      await expect(statusOf(readerId)).resolves.toBe("ready");
      await expect(statusOf(waitingId)).resolves.toBe("hidden");
      expect(requests).toHaveLength(1);
    });

    it("hides it also when the job that paid fails right after the profile is stored", async () => {
      const { readerId, waitingId } = await seedBoth(refused);
      const requests = answerProfile();
      vi.spyOn(repositories.lead, "updateIfContactUnchanged").mockRejectedValueOnce(
        new Error("Database is down"),
      );

      await expect(enrich(readerId)).resolves.toMatchObject({
        retryAfterSeconds: expect.any(Number),
      });
      await enrich(readerId);
      await deliverJobs(sentJobs.splice(0));

      await expect(statusOf(waitingId)).resolves.toBe("hidden");
      expect(requests).toHaveLength(1);
    });

    async function stopPaying(): Promise<void> {
      const { organizationId } = product;
      await prisma.organizationSubscription.deleteMany({ where: { organizationId } });
    }

    async function rejectLead(leadId: string): Promise<void> {
      await recordOutcome(product.organizationId, { leadId, outcome: "rejected" });
    }

    async function passAnHour(leadId: string): Promise<void> {
      const before = (date: Date): Date => new Date(date.getTime() - time.ONE_HOUR);
      const events = await repositories.leadEvent.listByLeadId(leadId);
      const { enrichedAt, id } = await prisma.person.findFirstOrThrow();
      assert(enrichedAt !== null);

      await prisma.person.update({ data: { enrichedAt: before(enrichedAt) }, where: { id } });
      await Promise.all(
        events.map(async ({ createdAt, id: eventId }) =>
          prisma.leadEvent.update({
            data: { createdAt: before(createdAt) },
            where: { id: eventId },
          }),
        ),
      );
    }

    it.each<{
      after: (leadId: string) => Promise<unknown>;
      before: (leadId: string) => Promise<unknown>;
      what: string;
    }>([
      {
        after: async (id) => repositories.lead.update(id, { status: "ready" }),
        before: async (id) => repositories.lead.update(id, { status: "new" }),
        what: "was being placed by what was known before",
      },
      { after: stopPaying, before: async () => undefined, what: "isn't paying at the moment" },
      {
        after: async (id) => undoOutcome(product.organizationId, id, "rejected"),
        before: rejectLead,
        what: "had rejected it, and undoes that",
      },
      {
        after: async (leadId) => {
          await rejectLead(leadId);
          await deliverQueued();
          await undoOutcome(product.organizationId, leadId, "rejected");
        },
        before: async () => undefined,
        what: "rejects it before it is judged again, and undoes that",
      },
      {
        after: async (leadId) => {
          const { organizationId } = product;
          await passAnHour(leadId);
          await recordOutcome(organizationId, { leadId, outcome: "contacted" });
          await undoOutcome(organizationId, leadId, "contacted");
          await undoOutcome(organizationId, leadId, "rejected");
        },
        before: rejectLead,
        what: "had rejected it, marks it as contacted, and undoes both",
      },
      {
        after: async (id) => undoOutcome(product.organizationId, id, "contacted"),
        before: async (leadId) =>
          recordOutcome(product.organizationId, { leadId, outcome: "contacted" }),
        what: "had marked it as contacted, and undoes that",
      },
      {
        after: async (id) => {
          await setLeadStatus(product.organizationId, id, "meeting");
          await setLeadStatus(product.organizationId, id, "ready");
        },
        before: async (leadId) =>
          recordOutcome(product.organizationId, { leadId, outcome: "contacted" }),
        what: "had marked it as contacted, and sets it back after more steps",
      },
    ])("hides the ready lead of the one that $what", async ({ after, before }) => {
      const { readerId, waitingId } = await seedBoth(refused);
      answerProfile();
      await before(waitingId);

      await enrich(readerId);
      await after(waitingId);
      await expect(statusOf(waitingId)).resolves.toBe("ready");
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("hidden");
    });

    it("judges the lead by a change of the exclusions once that has settled", async () => {
      await change({ exclusions: [] });
      const { readerId, waitingId } = await seedBoth(refused);
      const campaign = await findCampaignProduct(product.id, product.campaignId);
      assert(campaign !== null);
      await startWaiting(campaign);
      await change({ exclusions: ["Orbit Labs"] });
      sentJobs.splice(0);
      answerProfile();

      await enrich(readerId);
      await deliverQueued();
      expect(sentJobs).toMatchObject([{ leadId: waitingId, type: "lead.recheck" }]);
      await expect(statusOf(waitingId)).resolves.toBe("ready");
      await settleWaitingChanges({ campaignId: product.campaignId, productId: product.id });
      await deliverQueued();

      await expect(statusOf(waitingId)).resolves.toBe("hidden");
    });

    it.each<{ change: string; expected: LeadStatus; then: string[]; when: string[] }>([
      { change: "added", expected: "ready", then: ["Tern", "Orbit Labs"], when: ["Tern"] },
      { change: "removed", expected: "ready", then: ["Tern"], when: ["Tern", "Orbit Labs"] },
      {
        change: "spelled in another way",
        expected: "hidden",
        then: ["ORBIT labs"],
        when: ["Orbit Labs"],
      },
    ])(
      "leaves the lead $expected when its company is $change between that lookup and the recheck",
      async ({ expected, then, when }) => {
        await change({ exclusions: when });
        const { readerId, waitingId } = await seedBoth(refused);
        answerProfile();

        await enrich(readerId);
        expect(sentJobs).toMatchObject([{ leadId: waitingId, type: "lead.recheck" }]);
        await change({ exclusions: then });
        await deliverQueued();

        await expect(storedLead(waitingId)).resolves.toMatchObject({
          person: { company: "Orbit Labs" },
          status: expected,
        });
      },
    );

    it("leaves the lead alone that somebody contacted before it is judged again", async () => {
      const { readerId, waitingId: leadId } = await seedBoth(refused);
      answerProfile();

      await enrich(readerId);
      await recordOutcome(product.organizationId, { leadId, outcome: "contacted" });
      await deliverQueued();

      await expect(statusOf(leadId)).resolves.toBe("contacted");
    });

    it.each<{
      exclusion?: string;
      expected: LeadStatus;
      person: LeadSeed["person"];
      profile?: object;
      what: string;
    }>([
      { expected: "ready", person: { company: "Orbit Labs" }, what: "already named the company" },
      {
        expected: "ready",
        person: { company: "Tern", headline: PAST_JOB },
        profile: {
          ...profileAt({ companyName: "Tern", position: "VP Sales" }),
          headline: PAST_JOB,
        },
        what: "already named it as a past job",
      },
      { expected: "ready", person: { headline: HEADLINE }, what: "had the same headline" },
      { expected: "hidden", person: { company: "Tern" }, what: "named another company" },
      {
        expected: "hidden",
        person: { company: "Tern", headline: "Orbit Labs consultant, VP Sales at Tern" },
        what: "only mentioned it",
      },
      {
        exclusion: DOMAIN,
        expected: "hidden",
        person: { company: "Tern" },
        what: "named a company with another website",
      },
    ])(
      "leaves a lead $expected whose company is excluded later, and whose profile $what before the other one read it again",
      async ({ exclusion = "Orbit Labs", expected, person, profile }) => {
        await change({ exclusions: [] });
        await storeOrbit();
        const { id } = await seedLead(product, {
          ...onLinkedIn,
          lead: { ...onLinkedIn.lead, status: "ready" },
          person: { enrichedAt: LONG_AGO, profileUrl: LINKEDIN_URL, ...person },
        });
        await change({ exclusions: [exclusion] });
        const requests = answerProfile(profile);
        const { id: readerId } = await seedLead(
          await seedReadySubscriber("other-reader"),
          onLinkedIn,
        );

        await enrich(readerId);
        await deliverQueued();

        expect(requests).toHaveLength(1);
        await expect(statusOf(id)).resolves.toBe(expected);
      },
    );

    it("hides it also when only the post of the other one names the new job", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      answerFetch(linkedInProfileCall(), refused);
      const { id } = await seedLead(product, {
        ...onLinkedIn,
        lead: { ...onLinkedIn.lead, status: "ready" },
        person: { company: "Tern", enrichedAt: LONG_AGO, profileUrl: LINKEDIN_URL },
      });
      const { id: readerId } = await seedLead(await seedReadySubscriber("other-reader"), {
        ...onLinkedIn,
        signal: { ...onLinkedIn.signal, companyName: "Orbit Labs", kind: "job_change" },
      });

      await enrich(readerId);
      await deliverQueued();

      await expect(statusOf(id)).resolves.toBe("hidden");
    });
  });
});

describe("hiding who works for a competitor on D1 (integration)", () => {
  const RIVAL: Competitor = {
    name: "Orbit",
    domain: null,
    linkedinUrl: null,
    xHandle: null,
    logoUrl: null,
  };

  beforeEach(async () => {
    await change({ ...NO_TARGETS, competitors: [RIVAL] });
  });

  it.each<{ company?: object; competitor: Partial<Competitor>; what: string }>([
    {
      what: "LinkedIn page",
      company: { name: "Orbit Germany", linkedin_url: "https://linkedin.com/company/orbit" },
      competitor: {
        domain: "orbit.test",
        linkedinUrl: "https://www.linkedin.com/company/orbit/",
        name: "Orbit HQ",
      },
    },
    { what: "website", competitor: { domain: DOMAIN, name: "Tern" } },
    { what: "name", company: { name: "Orbit, Inc." }, competitor: {} },
  ])("hides a lead whose looked-up employer has its $what", async ({ company, competitor }) => {
    await change({ competitors: [{ ...RIVAL, ...competitor }] });
    const { id } = await seedAtOrbit();
    answerCompany(company);

    await enrich(id);

    await expect(storedLead(id)).resolves.toMatchObject({ status: "hidden", messages: {} });
    expect(sentJobs).toEqual([]);
  });

  it.each<{ competitor: Partial<Competitor>; person?: LeadSeed["person"]; what: string }>([
    { what: "at a namesake", competitor: { domain: "orbit-dental.example" } },
    {
      what: "who left it",
      competitor: { name: "Heron" },
      person: { headline: "Former VP Sales at Heron, now at Orbit" },
    },
  ])("makes a lead ready $what", async ({ competitor, person }) => {
    await change({ competitors: [{ ...RIVAL, ...competitor }] });
    const { id } = await seedAtOrbit({ person });
    answerCompany({ name: "Orbit" });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it("hides the leads nobody contacted once it is added, and brings them back without it", async () => {
    await change({ competitors: [] });
    const person = { company: "Orbit Inc" };
    const seeds: Array<[LeadStatus, LeadSeed]> = [
      ["new", { person }],
      ["ready", { person }],
      ["ready", { signal: { authorHeadline: "VP Sales at Orbit" } }],
      ["contacted", { person }],
      ["replied", { person }],
      ["meeting", { person }],
      ["won", { person }],
      ["rejected", { person }],
      ["ready", { person: { company: "Orbit Dental" } }],
      ["ready", { signal: { authorHeadline: "VP Sales at Orbit | At Nova now" } }],
    ];
    const ids: string[] = [];

    for (const [status, seed] of seeds) {
      ids.push((await seedLead(product, { ...seed, lead: { status } })).id);
    }

    const statuses = async () => Promise.all(ids.map(statusOf));
    const others = seeds.slice(3).map(([status]) => status);
    await change({ competitors: [RIVAL] });

    await applyChange();
    await expect(statuses()).resolves.toEqual(["hidden", "hidden", "hidden", ...others]);
    expect(lookedUpAgain()).toEqual([]);

    await change({ competitors: [] });
    await applyChange();
    await expect(statuses()).resolves.toEqual(["new", "new", "new", ...others]);
    expect(lookedUpAgain().toSorted()).toEqual(ids.slice(0, 3).toSorted());
  });

  interface Approach {
    connection?: Partial<Prisma.LeadConnectionUncheckedCreateInput>;
    message?: LeadMessageState;
  }

  async function approach(leadId: string, { connection, message }: Approach): Promise<void> {
    const { organizationId } = product;

    if (message !== undefined) {
      await prisma.leadMessage.create({
        data: {
          channel: "direct",
          direction: "outgoing",
          kind: "request",
          leadId,
          occurredAt: new Date(),
          organizationId,
          pressId: randomUUID(),
          sendTo: LINKEDIN_URL,
          state: message,
          text: "Hi Tobin",
        },
      });
    }

    if (connection !== undefined) {
      const { id: sendingAccountId } = await prisma.sendingAccount.create({
        data: { attemptedAt: new Date(), kind: "linkedin", organizationId, state: randomUUID() },
      });
      await prisma.leadConnection.create({
        data: {
          address: LINKEDIN_URL,
          leadId,
          organizationId,
          readAt: new Date(),
          sendingAccountId,
          ...connection,
        },
      });
    }
  }

  const approaches: Array<[LeadStatus, Approach]> = [
    ["ready", { message: "sent" }],
    ["ready", { message: "unconfirmed" }],
    ["ready", { connection: { relation: "requested" } }],
    ["ready", { connection: { relation: "connected" } }],
    ["ready", { connection: { acceptedAt: new Date(), relation: "stranger" } }],
    ["hidden", { message: "failed" }],
    ["hidden", { connection: { relation: "asked" } }],
    ["hidden", { connection: { relation: null } }],
  ];

  it("keeps the leads somebody already approached once it is added", async () => {
    await change({ competitors: [RIVAL] });
    const ids: string[] = [];

    for (const [, made] of approaches) {
      const { id } = await seedLead(product, {
        lead: { status: "ready" },
        person: { company: "Orbit Inc" },
      });
      await approach(id, made);
      ids.push(id);
    }

    await applyChange();

    await expect(Promise.all(ids.map(statusOf))).resolves.toEqual(
      approaches.map(([status]) => status),
    );
  });

  it.each<{ data: ProductChange; headline?: string; what: string }>([
    { data: { competitors: [RIVAL] }, what: "who works for a competitor" },
    {
      data: { competitors: [], exclusions: ["recruiter"] },
      headline: RECRUITER,
      what: "whose bio has an excluded word",
    },
  ])("shows a lead $what once looked up if already approached, and no other", async (row) => {
    await change(row.data);
    const enrichedAt = new Date();
    const { id: companyId } = await prisma.company.create({
      data: { domain: DOMAIN, enrichedAt, name: "Orbit" },
    });
    const person = { company: "Orbit", companyId, enrichedAt, headline: row.headline };
    const asked = await seedLead(product, { person });
    const other = await seedLead(product, { person });
    await approach(asked.id, { connection: { relation: "requested" } });

    await expect(enrich(asked.id)).resolves.toBe("acknowledged");
    await enrich(other.id);

    await expect(statusOf(asked.id)).resolves.toBe("ready");
    await expect(statusOf(other.id)).resolves.toBe("hidden");
  });

  it.each<{ how: string; lose: () => Promise<unknown> }>([
    {
      how: "deletes the disconnected account a week later",
      lose: async () => endOldAttempts(new Date(Date.now() + 10 * time.ONE_DAY)),
    },
    {
      how: "reads another profile of the lead",
      lose: async () => {
        for (const before of await prisma.leadConnection.findMany()) {
          await repositories.leadConnection.claimRead(
            { ...before, address: "https://linkedin.com/in/other", readAt: new Date() },
            before,
          );
        }
      },
    },
  ])("still knows who was asked to connect by hand once Huglead $how", async ({ lose }) => {
    const seed: LeadSeed = { lead: { status: "ready" }, person: { company: "Orbit Inc" } };
    const connections = [
      { relation: "requested" },
      { relation: "connected" },
      { relation: "stranger" },
    ] as const;
    const ids: string[] = [];

    for (const connection of connections) {
      const { id } = await seedLead(product, seed);
      await approach(id, { connection });
      ids.push(id);
    }

    await lose();
    await expect(prisma.leadConnection.count({ where: { relation: { not: null } } })).resolves.toBe(
      0,
    );
    await change({ competitors: [RIVAL] });
    await applyChange();

    await expect(Promise.all(ids.map(statusOf))).resolves.toEqual(["ready", "ready", "hidden"]);
  });

  const PAGE = "https://linkedin.com/company/orbit";

  it("hides nobody for a company nothing proves they work for once a competitor is added, and leaves it stored", async () => {
    await change({ competitors: [{ ...RIVAL, domain: DOMAIN, linkedinUrl: PAGE }] });
    const { id: named } = await prisma.company.create({
      data: { domain: DOMAIN, enrichedAt: new Date(), name: "Orbit" },
    });
    const { id: nameless } = await prisma.company.create({ data: { linkedinUrl: PAGE } });
    const seeds: LeadSeed[] = [named, nameless].flatMap((companyId) => [
      { person: { companyId, foundCompanyId: null }, signal: { authorHeadline: "Dad. Coffee." } },
      {
        person: { companyId, foundCompanyId: null },
        signal: { authorHeadline: "VP Sales at Tern" },
      },
      {
        person: { companyId, foundCompanyId: null },
        signal: { authorHeadline: "VP Sales at Orbit (2019-2022) | Dad" },
      },
      { person: { company: "Tern", companyId, foundCompanyId: null } },
    ]);
    const ids: string[] = [];

    for (const seed of seeds) {
      ids.push((await seedLead(product, { ...seed, lead: { status: "ready" } })).id);
    }

    const staff = await seedLead(product, {
      lead: { status: "ready" },
      person: { company: "Orbit", companyId: named },
    });
    const people = await prisma.person.findMany();

    await applyChange();

    await expect(Promise.all(ids.map(statusOf))).resolves.toEqual(ids.map(() => "ready"));
    await expect(statusOf(staff.id)).resolves.toBe("hidden");
    await expect(prisma.person.findMany()).resolves.toEqual(people);
  });

  it("hides who a lookup finds at a competitor's page, also when it names no company", async () => {
    await change({ ...NO_TARGETS, competitors: [{ ...RIVAL, linkedinUrl: PAGE }] });
    answerLinkedIn({ currentPosition: [{ position: "VP Sales", companyLinkedinUrl: PAGE }] });
    answerCompany({ domain: null, linkedin_url: null, name: null });
    const seed: LeadSeed = {
      lead: { personKey: LINKEDIN_URL },
      signal: { authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
    };
    const { id } = await seedLead(product, seed);

    await enrich(id);
    await expect(statusOf(id)).resolves.toBe("hidden");
    const { companyId } = await prisma.person.findUniqueOrThrow({
      where: { profileUrl: LINKEDIN_URL },
    });
    assert(companyId);

    await applyChange();

    await expect(
      prisma.person.findUniqueOrThrow({ where: { profileUrl: LINKEDIN_URL } }),
    ).resolves.toMatchObject({ companyId });
  });

  it.each([
    { isFound: false, stored: "nothing proves" },
    { isFound: true, stored: "an earlier lookup found" },
  ])(
    "goes by the page a lookup finds, not by one of the same name that $stored",
    async ({ isFound }) => {
      await change({ competitors: [{ ...RIVAL, linkedinUrl: PAGE }] });
      const { id: companyId } = await prisma.company.create({
        data: {
          enrichedAt: new Date(),
          linkedinUrl: "https://linkedin.com/company/orbit-dental",
          name: "Orbit",
        },
      });
      const { id } = await seedLead(product, {
        lead: { personKey: LINKEDIN_URL },
        person: {
          company: "Orbit",
          companyId,
          foundCompanyId: isFound ? companyId : null,
          profileUrl: LINKEDIN_URL,
        },
        signal: { authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
      });
      answerLinkedIn({
        currentPosition: [
          { companyName: "Orbit", companyUniversalName: "orbit", position: "VP Sales" },
        ],
      });
      answerCompany({ domain: null, linkedin_url: PAGE, name: "Orbit" });

      await enrich(id);

      await expect(statusOf(id)).resolves.toBe("hidden");
      const found = await prisma.company.findFirstOrThrow({ where: { linkedinUrl: PAGE } });
      await expect(prisma.person.findFirst()).resolves.toMatchObject({
        companyId: found.id,
        foundCompanyId: found.id,
      });
    },
  );

  it.each<{ competitor: Partial<Competitor>; found: string }>([
    { competitor: { linkedinUrl: PAGE }, found: "another page than the competitor's" },
    {
      competitor: { linkedinUrl: "https://linkedin.com/company/orbit-dental", name: "Orbit HQ" },
      found: "the page of a competitor with another name",
    },
  ])("keeps a lead whose employer is known by name when that finds $found", async (row) => {
    await change({ competitors: [{ ...RIVAL, ...row.competitor }] });
    const { id } = await seedLead(product, {
      person: { company: "Orbit", enrichedAt: new Date() },
    });
    routeAddress(COMPANY_SEARCH_URL, async () =>
      Response.json({ elements: [{ name: "Orbit", universalName: "orbit-dental" }] }),
    );
    answerCompany({
      domain: null,
      linkedin_url: "https://linkedin.com/company/orbit-dental",
      name: "Orbit",
    });

    await enrich(id);
    await expect(statusOf(id)).resolves.toBe("ready");

    await applyChange();
    await expect(statusOf(id)).resolves.toBe("ready");
  });

  const movedTo = (companyName: string): NonNullable<LeadSeed["signal"]> => ({
    companyName,
    kind: "job_change",
    source: "linkedin",
  });
  const NOW = new Date();
  const LONG_AGO = new Date(NOW.getTime() - time.THIRTY_DAYS);

  it.each<{ expected: LeadStatus; rival?: Partial<Competitor>; seed: LeadSeed; what: string }>([
    {
      what: "whose post names a namesake by its website, also once the name is stored",
      expected: "ready",
      rival: { domain: "orbit.example" },
      seed: {
        person: { company: "Orbit Inc" },
        signal: { companyDomain: "orbit-dental.example", companyName: "Orbit", source: "web" },
      },
    },
    {
      what: "whose post names the competitor's website, also once the name is stored",
      expected: "hidden",
      rival: { domain: "orbit.example", name: "Orbit HQ" },
      seed: {
        person: { company: "Orbit" },
        signal: { companyDomain: "orbit.example", companyName: "Orbit", source: "web" },
      },
    },
    {
      what: "who works elsewhere now, whatever website the post names",
      expected: "ready",
      rival: { domain: "orbit.example" },
      seed: {
        person: { company: "Nova" },
        signal: { companyDomain: "orbit.example", companyName: "Orbit", source: "web" },
      },
    },
    {
      what: "who left the new job by the time the profile was read",
      expected: "ready",
      seed: { person: { company: "Nova", enrichedAt: NOW }, signal: movedTo("Orbit") },
    },
    {
      what: "who left the new job for the competitor by then",
      expected: "hidden",
      seed: { person: { company: "Orbit", enrichedAt: NOW }, signal: movedTo("Nova") },
    },
    {
      what: "whose profile names no job since the new one",
      expected: "hidden",
      seed: { person: { company: null, enrichedAt: NOW }, signal: movedTo("Orbit") },
    },
    {
      what: "who left the competitor after the profile was read",
      expected: "ready",
      seed: { person: { company: "Orbit", enrichedAt: LONG_AGO }, signal: movedTo("Nova") },
    },
    {
      what: "who joined the competitor after the profile was read",
      expected: "hidden",
      seed: { person: { company: "Nova", enrichedAt: LONG_AGO }, signal: movedTo("Orbit") },
    },
  ])("leaves a lead $expected $what", async ({ expected, rival, seed }) => {
    await change({ competitors: [{ ...RIVAL, ...rival }] });
    const { id } = await seedLead(product, { ...seed, lead: { status: "ready" } });

    await applyChange();

    await expect(statusOf(id)).resolves.toBe(expected);
  });

  it("goes by the page of the employer that the profile names instead of the new job's", async () => {
    const linkedinUrl = "https://linkedin.com/company/orbit";
    await change({ competitors: [{ ...RIVAL, linkedinUrl, name: "Orbit HQ" }] });
    const { id: companyId } = await prisma.company.create({
      data: { enrichedAt: NOW, linkedinUrl, name: "Orbit Germany" },
    });
    const { id } = await seedLead(product, {
      lead: { status: "ready" },
      person: { company: "Orbit Germany", companyId, enrichedAt: NOW },
      signal: { ...movedTo("Nova"), companyDomain: "nova.example" },
    });

    await applyChange();

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it("hides who a lookup finds at a competitor's page after a new job without a website", async () => {
    await change({ competitors: [{ ...RIVAL, linkedinUrl: PAGE, name: "Orbit HQ" }] });
    const { id } = await seedLead(product, {
      lead: { personKey: LINKEDIN_URL },
      signal: { ...movedTo("Orbit"), authorProfileUrl: LINKEDIN_URL },
    });
    answerLinkedIn({
      currentPosition: [{ companyLinkedinUrl: PAGE, companyName: "Orbit", position: "VP Sales" }],
    });
    answerCompany({ domain: null, linkedin_url: PAGE, name: "Orbit" });

    await enrich(id);

    await expect(statusOf(id)).resolves.toBe("hidden");
  });

  it("goes by no page that was found before the new job", async () => {
    await change({ competitors: [{ ...RIVAL, linkedinUrl: PAGE, name: "Orbit HQ" }] });
    const { id: companyId } = await prisma.company.create({
      data: { enrichedAt: LONG_AGO, linkedinUrl: PAGE, name: "Orbit" },
    });
    const { id } = await seedLead(product, {
      lead: { status: "ready" },
      person: { company: "Orbit", companyId, enrichedAt: LONG_AGO },
      signal: movedTo("Orbit"),
    });

    await applyChange();

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it("hides the staff of a competitor in one campaign at a time, without paying for anything", async () => {
    const { campaignId } = await addCampaign(product);
    const campaigns = [product, { ...product, campaignId }];
    const seedEach = async (status: LeadStatus, person: LeadSeed["person"]) =>
      Promise.all(campaigns.map(async (owner) => seedLead(owner, { lead: { status }, person })));
    const statuses = async (leads: ReadonlyArray<{ id: string }>) =>
      Promise.all(leads.map(async ({ id }) => statusOf(id)));
    const waiting = await seedEach("new", { company: "Orbit" });
    const shown = await seedEach("ready", { company: "Orbit" });
    const contacted = await seedEach("contacted", { company: "Orbit" });
    const rejected = await seedEach("rejected", { company: "Orbit" });
    const others = await seedEach("ready", { headline: "Founder at Nova, past CTO at Orbit" });

    await applyChange();
    await expect(statuses(waiting)).resolves.toEqual(["hidden", "new"]);
    await expect(statuses(shown)).resolves.toEqual(["hidden", "ready"]);

    await deliver({ ...NOTHING_CHANGED, productId: product.id, campaignId });
    await expect(statuses([...waiting, ...shown])).resolves.toEqual(Array(4).fill("hidden"));
    await expect(statuses(contacted)).resolves.toEqual(["contacted", "contacted"]);
    await expect(statuses(rejected)).resolves.toEqual(["rejected", "rejected"]);
    await expect(statuses(others)).resolves.toEqual(["ready", "ready"]);
    expect(sentJobs).toEqual([]);
    await expect(prisma.providerUsage.count()).resolves.toBe(0);
  });

  it("checks every shown lead, and leaves one alone that is contacted meanwhile", async () => {
    const count = 60;
    const { id: personId } = await prisma.person.create({
      data: { profileUrl: "https://linkedin.com/in/robin", company: "Orbit" },
    });
    await prisma.lead.createMany({
      data: Array.from({ length: count }, () => ({
        organizationId: product.organizationId,
        campaignId: product.id,
        productId: product.id,
        personId,
        personKey: randomUUID(),
        status: "ready",
        topScore: 80,
        messages: {},
      })),
    });
    const { id: contacted } = await prisma.lead.findFirstOrThrow({ orderBy: { id: "asc" } });
    const hide = repositories.lead.hideUnlessApproached.bind(repositories.lead);
    vi.spyOn(repositories.lead, "hideUnlessApproached").mockImplementation(async (...input) => {
      await prisma.lead.update({ where: { id: contacted }, data: { status: "contacted" } });
      return hide(...input);
    });

    await applyChange();

    await expect(statusOf(contacted)).resolves.toBe("contacted");
    await expect(prisma.lead.count({ where: { status: "hidden" } })).resolves.toBe(count - 1);
  });

  it.each<[LeadStatus, LeadStatus]>([
    ["ready", "hidden"],
    ["contacted", "contacted"],
  ])("leaves a %s lead %s when its employer is found only later", async (status, expected) => {
    const { id } = await seedLead(product, {
      lead: { personKey: LINKEDIN_URL, status },
      signal: { authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
    });
    answerLinkedIn({
      firstName: "Robin",
      currentPosition: [{ companyName: "Orbit", position: "VP Sales" }],
    });

    await deliver({ type: "lead.enrich", leadId: id, factsOnly: true });

    await expect(storedLead(id)).resolves.toMatchObject({
      status: expected,
      person: { company: "Orbit" },
    });
  });
});

describe("deciding on a headline that may name a past job at a competitor on D1 (integration)", () => {
  const HEADLINES = [
    "VP Sales at Orbit | At Nova now",
    "VP Sales at Orbit | Open to opportunities",
    "Ehemaliger Sales Manager at Orbit",
  ];
  const ORBIT_PAGE = { name: "Orbit", universalName: "orbit" };
  const profileWith = (...currentPosition: object[]) => ({ currentPosition, firstName: "Robin" });
  const ANSWERS: Array<{ expected: LeadStatus; profile: object | null; what: string }> = [
    {
      what: "the profile names the competitor",
      profile: profileWith({ companyName: "Orbit", position: "VP Sales" }),
      expected: "hidden",
    },
    {
      what: "the profile names another employer",
      profile: profileWith({ companyName: "Nova", position: "CTO" }),
      expected: "ready",
    },
    { what: "the profile names no employer", profile: profileWith(), expected: "ready" },
    { what: "no profile is found", profile: null, expected: "ready" },
  ];

  beforeEach(async () => {
    const linkedinUrl = "https://linkedin.com/company/orbit";
    const rival = { domain: null, linkedinUrl, logoUrl: null, name: "Orbit", xHandle: null };
    await change({ ...NO_TARGETS, competitors: [rival] });
    answerNoPersonSearch();
    routeAddress(COMPANY_URL, async () => Response.json({ output: null, raw: {} }));
    routeAddress(COMPANY_SEARCH_URL, async () => Response.json({ elements: [ORBIT_PAGE] }));
  });

  it.each(HEADLINES.flatMap((headline) => ANSWERS.map((answer) => ({ ...answer, headline }))))(
    "leaves the lead $expected when $what, with the headline $headline",
    async ({ expected, headline, profile }) => {
      const { id } = await seedLead(product, {
        lead: { personKey: LINKEDIN_URL, status: "new" },
        signal: {
          authorHeadline: headline,
          authorProfileUrl: LINKEDIN_URL,
          source: "linkedin",
        },
      });
      answerLinkedIn(profile === null ? null : { ...profile, headline });

      await enrich(id);

      await expect(statusOf(id)).resolves.toBe(expected);
    },
  );
});

describe("hiding a lead while another one asks about its company on D1 (integration)", () => {
  const ABROAD = { location: "Toronto, Ontario, Canada" };

  async function enrichDuringLookup(answer: () => Response, person: LeadSeed["person"] = ABROAD) {
    const first = await seedAtOrbit({ person: { location: "Berlin, Germany" } });
    const second = await seedAtOrbit({ person });
    const lookups: Request[] = [];
    routeFetch(COMPANY_URL, async (request) => {
      lookups.push(request);

      if (lookups.length === 1) {
        await expect(enrich(second.id)).resolves.toBe("acknowledged");
      }

      return answer();
    });
    await enrich(first.id);

    return { first, lookups, second };
  }

  async function deliverWaiting(): Promise<void> {
    const [waiting, ...more] = enrichJobs();
    assert.ok(waiting !== undefined && more.length === 0);
    sentJobs.splice(sentJobs.indexOf(waiting), 1);
    expect(jobDelays.get(waiting)).toBe(60);
    await deliver(waiting);
  }

  it("waits for the answer instead of deciding without it", async () => {
    const answer = () => Response.json({ output: ORBIT, raw: {} });
    const { first, lookups, second } = await enrichDuringLookup(answer);
    await expect(statusOf(first.id)).resolves.toBe("ready");
    await expect(statusOf(second.id)).resolves.toBe("new");

    await deliverWaiting();

    expect(lookups).toHaveLength(1);
    await expect(statusOf(second.id)).resolves.toBe("ready");
    expect(sentJobs).toEqual([]);
  });

  it("writes no message for a lead whose company turns out to be another kind", async () => {
    const other = { ...ORBIT, employees: "10,001+" };
    const answer = () => Response.json({ output: other, raw: {} });
    const { first, second } = await enrichDuringLookup(answer, { location: "Berlin, Germany" });

    await deliverWaiting();

    await expect(statusOf(first.id)).resolves.toBe("hidden");
    await expect(statusOf(second.id)).resolves.toBe("hidden");
    expect(sentJobs).toEqual([]);
  });

  it("asks once itself when the other lookup failed, and then decides", async () => {
    const refuse = () => Response.json({ error: "invalid" }, { status: httpStatus.BAD_REQUEST });
    const { first, lookups, second } = await enrichDuringLookup(refuse);

    await deliverWaiting();

    expect(lookups).toHaveLength(2);
    await expect(statusOf(first.id)).resolves.toBe("ready");
    await expect(statusOf(second.id)).resolves.toBe("hidden");
    expect(enrichJobs()).toEqual([]);
  });

  it("stops waiting for a lookup that never ends", async () => {
    const lookups = answerCompany();
    const { id, person } = await seedAtOrbit({ person: { location: "Berlin, Germany" } });
    await claimOnce(`engine:company:${String(person?.companyId)}`, time.ONE_DAY);
    await enrich(id);
    let waits = 0;

    while (enrichJobs().length > 0 && waits < 20) {
      waits += 1;
      await deliverWaiting();
    }

    expect(waits).toBe(6);
    expect(lookups).toEqual([]);
    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it("does not start counting again when it waits for the person in between", async () => {
    const { id, person } = await seedAtOrbit({ person: { enrichedAt: null } });
    const profileUrl = String(person?.profileUrl);
    await claimOnce(`engine:enrich:${profileHash(profileUrl)}`, time.ONE_DAY);
    const waiting = { type: "lead.enrich", leadId: id, companyWaits: 5 } as const;

    await deliver(waiting);

    expect(sentJobs).toEqual([waiting]);
  });

  it("waits for a product with competitors, whose employees the answer can show", async () => {
    const linkedinUrl = "https://linkedin.com/company/orbit";
    const rival = { name: "Tern", domain: null, linkedinUrl, xHandle: null, logoUrl: null };
    await change({ ...NO_TARGETS, competitors: [rival] });

    const { first, second } = await enrichDuringLookup(() =>
      Response.json({ output: { ...ORBIT, linkedin_url: linkedinUrl }, raw: {} }),
    );
    await expect(statusOf(second.id)).resolves.toBe("new");
    await deliverWaiting();

    await expect(statusOf(first.id)).resolves.toBe("hidden");
    await expect(statusOf(second.id)).resolves.toBe("hidden");
  });

  it("waits for a product that only excludes companies", async () => {
    await change({ ...NO_TARGETS, exclusions: ["Orbit Labs"] });

    const { first, lookups, second } = await enrichDuringLookup(() =>
      Response.json({ output: ORBIT, raw: {} }),
    );
    await expect(statusOf(second.id)).resolves.toBe("new");
    await deliverWaiting();

    await expect(statusOf(first.id)).resolves.toBe("hidden");
    await expect(statusOf(second.id)).resolves.toBe("hidden");
    expect(lookups).toHaveLength(1);
  });

  it("does not wait for a product without targets", async () => {
    await change(NO_TARGETS);

    const { first, lookups, second } = await enrichDuringLookup(() =>
      Response.json({ output: ORBIT, raw: {} }),
    );

    expect(lookups).toHaveLength(1);
    await expect(statusOf(first.id)).resolves.toBe("ready");
    await expect(statusOf(second.id)).resolves.toBe("ready");
  });
});

describe("hiding a lead during a preview on D1 (integration)", () => {
  it("keeps who works at an excluded company out of the five, also without any targets", async () => {
    const unpaid = await seedUnpaid({
      ...NO_TARGETS,
      exclusions: ["Orbit Labs"],
      previewEndsAt: previewTimes.searching(),
    });
    const { id: companyId } = await prisma.company.create({
      data: { domain: DOMAIN, enrichedAt: new Date(), name: "Orbit Labs" },
    });
    const { id: atOrbit } = await seedLead(unpaid, {
      person: { companyId, enrichedAt: new Date() },
    });
    const { id: elsewhere } = await seedLead(unpaid, {
      person: { enrichedAt: new Date() },
    });

    await enrich(atOrbit);
    await enrich(elsewhere);

    await expect(statusOf(atOrbit)).resolves.toBe("hidden");
    await expect(statusOf(elsewhere)).resolves.toBe("new");
  });

  it("looks up the one that takes its place among the five, and nobody else", async () => {
    const unpaid = await seedUnpaid({ ...TARGETS, previewEndsAt: previewTimes.searching() });
    const at = (index: number) => new Date(Date.now() + index);
    const { id: companyId } = await prisma.company.create({
      data: { country: "CA", domain: "north.example", enrichedAt: new Date() },
    });
    const { id: elsewhere } = await seedLead(unpaid, {
      lead: { createdAt: at(0) },
      person: { companyId, enrichedAt: new Date(), location: "Toronto, Canada" },
    });
    const { id: companyAtHome } = await repositories.company.findOrCreate({ domain: DOMAIN });

    for (const index of [1, 2, 3, 4]) {
      await seedLead(unpaid, {
        lead: { createdAt: at(index) },
        person: { companyId: companyAtHome, enrichedAt: new Date() },
      });
    }

    const { id: next } = await seedLead(unpaid, { lead: { createdAt: at(5) } });
    await seedLead(unpaid, { lead: { createdAt: at(6) } });

    await enrich(elsewhere);

    await expect(statusOf(elsewhere)).resolves.toBe("hidden");
    expect(enrichJobs().map(({ leadId }) => leadId)).toEqual([next]);

    sentJobs.length = 0;
    await enrich(elsewhere);

    expect(enrichJobs().map(({ leadId }) => leadId)).toEqual([next]);
  });

  it.each<{ expected: LeadStatus; signal: LeadSeed["signal"]; what: string }>([
    {
      what: "only a guessed website says otherwise",
      expected: "new",
      signal: { kind: "launch", source: "web" },
    },
    {
      what: "its LinkedIn page says so",
      expected: "hidden",
      signal: {
        kind: "hiring",
        parentUrl: "https://linkedin.com/company/orbit",
        source: "linkedin",
      },
    },
  ])("leaves a lead known by its company $expected when $what", async ({ expected, signal }) => {
    env.CONTEXT_DEV_API_KEY = "context-test-key";
    const domain = "orbit-grill.example";
    const page = "https://linkedin.com/company/orbit-grill";
    const rival = { domain: null, linkedinUrl: page, logoUrl: null, name: "Grill", xHandle: null };
    const unpaid = await seedUnpaid({
      ...TARGETS,
      competitors: [rival],
      previewEndsAt: previewTimes.searching(),
    });
    const { id } = await seedLead(unpaid, {
      lead: { personKey: `company:${domain}` },
      signal: { authorProfileUrl: null, companyDomain: domain, companyName: "Orbit", ...signal },
    });
    const job = { title: "Owner", company: { name: "Orbit" } };
    const location = { city: "Lyon", country_code: "FR", region: null };
    answerFetch(PEOPLE_SEARCH_URL, () =>
      Response.json({
        results: [{ location, name: "Robin Orbit", profiles: [LINKEDIN_URL], role: job }],
      }),
    );
    const person = {
      current_role: { title: "Owner", organization: { domain, name: "Orbit" } },
      location: { display: "Lyon, France" },
      name: { full: "Robin Orbit" },
    };
    answerFetch(PEOPLE_ENRICH_URL, () =>
      Response.json({ match: { person, score: 80, status: "candidate" } }),
    );
    routeFetch(COMPANY_URL, async (request) => {
      const isPage = (await request.text()).includes("linkedin_url");
      const facts = { country: "FR", industry: "Restaurants", location: "Lyon, France" };
      const found = isPage
        ? { domain: null, linkedin_url: "https://linkedin.com/company/orbit" }
        : { domain, linkedin_url: page };

      return Response.json({ output: { ...ORBIT, ...facts, ...found, name: "Orbit" }, raw: {} });
    });

    await enrich(id);

    await expect(storedLead(id)).resolves.toMatchObject({
      person: { location: "Lyon, France", profileUrl: LINKEDIN_URL },
      status: expected,
    });
  });

  it("still hides who lives elsewhere when no money is left for the company", async () => {
    const unpaid = await seedUnpaid({
      previewEndsAt: previewTimes.searching(),
      targetLocations: ["Germany"],
    });
    const lookups = answerCompany();
    const { id: companyId } = await repositories.company.findOrCreate({ domain: DOMAIN });
    const { id } = await seedLead(unpaid, {
      person: { companyId, enrichedAt: new Date(), location: "Toronto, Canada" },
    });
    vi.spyOn(repositories.providerUsage, "reserveCost").mockResolvedValue(null);

    await expect(enrich(id)).resolves.toBe("acknowledged");

    await expect(statusOf(id)).resolves.toBe("hidden");
    expect(lookups).toEqual([]);
  });

  it("waits for money another call holds, and hides only once it gives up", async () => {
    const unpaid = await seedUnpaid({
      previewEndsAt: previewTimes.searching(),
      targetLocations: ["Germany"],
    });
    const { id: companyId } = await repositories.company.findOrCreate({ domain: DOMAIN });
    const { id: leadId } = await seedLead(unpaid, {
      person: { companyId, enrichedAt: new Date(), location: "Toronto, Canada" },
    });
    const { id: next } = await seedLead(unpaid);
    vi.spyOn(repositories.providerUsage, "reserveCost").mockResolvedValue(null);
    vi.spyOn(repositories.providerUsage, "costOfUnpaidRun").mockResolvedValue({
      reservedMicros: 1,
      settledMicros: 0,
    });

    await expect(enrich(leadId)).resolves.toEqual({
      retryAfterSeconds: previewConstants.busyRetrySeconds,
    });
    await expect(statusOf(leadId)).resolves.toBe("new");

    await deliver({ type: "lead.enrich", leadId }, previewConstants.busyTries);

    await expect(statusOf(leadId)).resolves.toBe("hidden");
    expect(enrichJobs().map((job) => job.leadId)).toEqual([next]);
  });
});

describe("paying after a preview that hid leads on D1 (integration)", () => {
  const { sources } = memorySource();
  const ABROAD = { enrichedAt: new Date(), location: "Toronto, Ontario, Canada" };

  async function hiddenInPreview(domains: readonly string[]) {
    const unpaid = await seedUnpaid({
      ...TARGETS,
      onboardingStep: "payment",
      previewEndsAt: previewTimes.searching(),
    });
    const leadIds: string[] = [];
    env.TREG_TOKEN = undefined;

    for (const domain of domains) {
      const { id: companyId } = await repositories.company.findOrCreate({ domain });
      const { id } = await seedLead(unpaid, { person: { ...ABROAD, companyId } });
      await enrich(id);
      await expect(statusOf(id)).resolves.toBe("hidden");
      leadIds.push(id);
    }

    expect(sentJobs).toEqual([]);
    env.TREG_TOKEN = "treg-test-token";
    await subscribePaying(unpaid.organizationId);
    await prisma.product.update({ where: { id: unpaid.id }, data: { status: "building" } });
    answerModel({});

    return { leadIds, unpaid };
  }

  async function build({ id: productId }: Subscriber) {
    return deliverJobs([{ type: "profile.build", productId }], {
      "profile.build": async () => (message) => buildProfileJob(message, sources),
    });
  }

  it("gives the customer a lead whose company turns out to be in a chosen country", async () => {
    const { leadIds, unpaid } = await hiddenInPreview([DOMAIN, "other.example"]);
    const [home = "", abroad = ""] = leadIds;
    const lookups: string[] = [];
    routeFetch(COMPANY_URL, async (request) => {
      const { domain } = z.object({ domain: z.string() }).parse(await request.json());
      lookups.push(domain);
      const place = domain === DOMAIN ? {} : { country: "CA", location: "Toronto, Canada" };
      return Response.json({ output: { ...ORBIT, domain, ...place }, raw: {} });
    });

    await expect(build(unpaid)).resolves.toEqual(["acknowledged"]);

    expect(lookups).toEqual([]);
    expect(lookedUpAgain().toSorted()).toEqual(leadIds.toSorted());
    await deliverJobs(enrichJobs());
    expect(lookups.toSorted()).toEqual([DOMAIN, "other.example"]);
    await expect(statusOf(abroad)).resolves.toBe("hidden");
    await expect(statusOf(home)).resolves.toBe("ready");
  });

  it("queues one job per lead when the build is delivered again", async () => {
    const { leadIds, unpaid } = await hiddenInPreview([DOMAIN, "other.example"]);
    const { id: waiting } = await seedLead(unpaid);
    const send = workerEnv.JOBS.sendBatch.bind(workerEnv.JOBS);
    let isQueueDown = true;
    vi.spyOn(workerEnv.JOBS, "sendBatch").mockImplementation(async (messages) => {
      const batch = [...messages];

      if (isQueueDown && batch.some(({ body }) => body.type === "lead.enrich")) {
        throw new Error("Queue is down");
      }

      return send(batch);
    });

    await expect(build(unpaid)).resolves.toEqual([RETRIED]);
    expect(enrichJobs()).toEqual([]);
    isQueueDown = false;

    await expect(build(unpaid)).resolves.toEqual(["acknowledged"]);
    await expect(build(unpaid)).resolves.toEqual(["acknowledged"]);

    expect(lookedUpAgain().toSorted()).toEqual([...leadIds, waiting].toSorted());
  });
});

describe("a changed targeting and the leads it hid on D1 (integration)", () => {
  it.each<{ change: ProductChange; company: object; what: string }>([
    { what: "place", company: { country: "FR" }, change: { targetLocations: ["Europe"] } },
    {
      what: "industry",
      company: { industry: "Hospitals" },
      change: { targetIndustries: ["Software", "Healthcare"] },
    },
    { what: "size", company: { size: "1-10" }, change: { targetCompanySizes: ["1-10"] } },
    {
      what: "type",
      company: { type: "Public Company" },
      change: { targetCompanyTypes: ["Other"] },
    },
    { what: "exclusion", company: { name: "Tern" }, change: { exclusions: ["Heron"] } },
    {
      what: "whole targeting",
      company: { country: "FR", size: "1-10" },
      change: {
        targetCompanySizes: [],
        targetCompanyTypes: [],
        targetIndustries: [],
        targetLocations: [],
        targetTitles: [],
      },
    },
  ])(
    "brings a lead back once its $what fits, with stored facts and one more lookup",
    async (row) => {
      await change({ exclusions: ["Tern"] });
      const { id } = await seedHidden(row.company);
      const { id: other } = await seedHidden({ country: "JP", size: "5001-10000" });
      const clearsAll = row.what === "whole targeting";

      await applyChange();
      await expect(statusOf(id)).resolves.toBe("hidden");
      await change(row.change);
      await applyChange();
      await applyChange();

      await expect(statusOf(id)).resolves.toBe("new");
      await expect(statusOf(other)).resolves.toBe(clearsAll ? "new" : "hidden");
      expect(lookedUpAgain().toSorted()).toEqual((clearsAll ? [id, other] : [id]).toSorted());
      await expect(prisma.providerUsage.count()).resolves.toBe(0);
    },
  );

  it("looks each lead up once when two changes are handled at the same moment", async () => {
    const leads = [await seedHidden({ country: "FR" }), await seedHidden({ country: "FR" })];
    await change({ targetLocations: ["France"] });

    await Promise.all([applyChange(), applyChange(), applyChange()]);

    expect(lookedUpAgain().toSorted()).toEqual(leads.map(({ id }) => id).toSorted());
  });

  it("checks every hidden lead, however many there are, and those of no other product", async () => {
    const count = 120;
    const { id: companyId } = await prisma.company.create({
      data: { domain: "far.example", country: "FR" },
    });
    const { id: personId } = await prisma.person.create({
      data: { profileUrl: "https://linkedin.com/in/robin", companyId },
    });
    const other = await seedReadySubscriber("other");
    const hidden = { personId, status: "hidden", topScore: 80, messages: {} } as const;
    await prisma.lead.createMany({
      data: [
        ...Array.from({ length: count }, () => ({
          ...hidden,
          organizationId: product.organizationId,
          campaignId: product.id,
          productId: product.id,
          personKey: randomUUID(),
        })),
        {
          ...hidden,
          organizationId: other.organizationId,
          campaignId: other.id,
          productId: other.id,
          personKey: randomUUID(),
        },
      ],
    });
    await change({ targetLocations: ["France"] });

    await applyChange();

    await expect(
      prisma.lead.count({ where: { productId: product.id, status: "new" } }),
    ).resolves.toBe(count);
    await expect(
      prisma.lead.count({ where: { productId: other.id, status: "hidden" } }),
    ).resolves.toBe(1);
    expect(new Set(lookedUpAgain()).size).toBe(count);
    expect(lookedUpAgain()).toHaveLength(count);
  });

  it("never hides a lead that is already shown", async () => {
    const { id } = await seedHidden({ country: "DE" }, { lead: { status: "ready" } });
    await change({ targetLocations: ["Japan"] });

    await applyChange();

    await expect(statusOf(id)).resolves.toBe("ready");
  });

  it("hides the lead again and retries when its lookup cannot be queued", async () => {
    const { id } = await seedHidden({ country: "FR" });
    await change({ targetLocations: ["France"] });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    failNextSend(new Error("Queue is down"));

    await expect(applyChange()).resolves.toMatchObject({ retryAfterSeconds: expect.any(Number) });
    await expect(statusOf(id)).resolves.toBe("hidden");
    expect(sentJobs).toEqual([]);

    await expect(applyChange()).resolves.toBe("acknowledged");
    expect(lookedUpAgain()).toEqual([id]);
  });

  it("does nothing for a product that is gone, or that goes while its leads are checked", async () => {
    const message = { ...NOTHING_CHANGED, productId: product.id, campaignId: product.id };
    await seedHidden({ country: "FR" });
    await change({ targetLocations: ["France"] });
    const list = repositories.lead.listNextByStatus.bind(repositories.lead);
    vi.spyOn(repositories.lead, "listNextByStatus").mockImplementationOnce(async (...input) => {
      const leads = await list(...input);
      await prisma.product.delete({ where: { id: message.productId } });
      return leads;
    });

    await expect(applyTargetingJob(message)).resolves.toBeUndefined();
    await expect(applyTargetingJob(message)).resolves.toBeUndefined();

    expect(sentJobs).toEqual([]);
  });
});
