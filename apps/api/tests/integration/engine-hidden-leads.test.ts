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
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { applyTargetingJob } from "../../src/engine/jobs/apply-targeting.job.js";
import { buildProfileJob } from "../../src/engine/jobs/build-profile.job.js";
import type { EngineMessage, EngineMessageOf } from "../../src/engine/messages.js";
import { profileHash } from "../../src/engine/person.js";
import { previewConstants } from "../../src/engine/preview/constants.js";
import { endOldAttempts } from "../../src/engine/sending/attempts.js";
import { storeSignals } from "../../src/engine/signals.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { env } from "../../src/env.js";
import { claimOnce } from "../../src/lib/claims.js";
import { addCampaign, changeProduct, type ProductData } from "../helpers/campaign-product.js";
import {
  failNextSend,
  jobDelays,
  sentJobs,
  env as workerEnv,
} from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { type LeadSeed, seedLead, storedLead } from "../helpers/engine-leads.js";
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

  it("hides nothing for a product without targets, not even an excluded company", async () => {
    await change({
      exclusions: ["orbit labs", DOMAIN],
      targetCompanySizes: [],
      targetCompanyTypes: [],
      targetIndustries: [],
      targetLocations: [],
      targetTitles: [],
    });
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
