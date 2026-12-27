import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { sendLeadsWithoutFacts } from "../../src/engine/leads-without-facts.js";
import { env } from "../../src/env.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { seedLead } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, seedSubscriber, type Subscriber } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerLinkedIn, LINKEDIN_URL, MEMBER_URL } from "../helpers/person-lookups.js";
import { seedUnpaid } from "../helpers/preview.js";

const LONG_AGO = new Date(Date.now() - time.ONE_DAY);

let product: Subscriber;

async function seedFoundBefore(owner: Subscriber, profileUrl: string, enrichedAt?: Date) {
  return seedLead(owner, {
    lead: { createdAt: LONG_AGO, personKey: profileUrl, status: "contacted" },
    person: { email: "robin@orbit.example", enrichedAt, profileUrl, updatedAt: LONG_AGO },
    signal: { authorProfileUrl: profileUrl, source: "linkedin" },
  });
}

async function jobsOfTick(now?: Date) {
  sentJobs.length = 0;
  await sendLeadsWithoutFacts(now);
  return [...sentJobs];
}

beforeEach(async () => {
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  await resetEngine();
  product = await seedSubscriber("without-facts");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("filling in the facts of leads found before, on D1 (integration)", () => {
  it("looks up each person once, and changes nothing else about the lead", async () => {
    const requests = answerLinkedIn(
      { firstName: "Robin", publicIdentifier: "robin-orbit" },
      MEMBER_URL,
    );
    const { id: leadId, statusChangedAt } = await seedFoundBefore(product, MEMBER_URL);
    const jobs = await jobsOfTick();
    expect(jobs).toEqual([{ type: "lead.enrich", leadId, factsOnly: true }]);
    sentJobs.length = 0;

    await expect(deliverJobs(jobs)).resolves.toEqual(["acknowledged"]);

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({
      status: "contacted",
      statusChangedAt,
      person: { email: "robin@orbit.example", linkedinUrl: LINKEDIN_URL, name: "Robin" },
    });
    expect(sentJobs).toEqual([]);
    await expect(jobsOfTick()).resolves.toEqual([]);
    await expect(jobsOfTick(new Date(Date.now() + time.ONE_DAY))).resolves.toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("tries a person who could not be looked up again only after six hours", async () => {
    env.TREG_TOKEN = undefined;
    const { id: leadId } = await seedFoundBefore(product, LINKEDIN_URL);
    await deliverJobs(await jobsOfTick());

    await expect(jobsOfTick()).resolves.toEqual([]);
    await expect(
      jobsOfTick(
        new Date(Date.now() + engineConstants.withoutFacts.retryAfterMs + time.ONE_MINUTE),
      ),
    ).resolves.toEqual([{ type: "lead.enrich", leadId, factsOnly: true }]);
  });

  it("takes ten leads at a time, and none of an organization that does not pay", async () => {
    await seedFoundBefore(await seedUnpaid(), "https://linkedin.com/in/unpaid");

    for (let index = 0; index <= engineConstants.withoutFacts.leadsPerTick; index += 1) {
      await seedFoundBefore(product, `https://linkedin.com/in/robin-${String(index)}`);
    }

    const jobs = await jobsOfTick();
    expect(jobs).toHaveLength(10);
    const leads = await repositories.lead.listIdsByStatus(product.id, ["contacted"]);
    expect(jobs.every((job) => "leadId" in job && leads.includes(job.leadId))).toBe(true);
  });
});
