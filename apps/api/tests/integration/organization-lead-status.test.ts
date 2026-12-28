import { errors, httpStatus } from "@huglead/shared/constants";
import {
  LeadResponseSchema,
  type SettableLeadStatus,
  SettableLeadStatusSchema,
} from "@huglead/shared/dtos";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign, createProduct } from "../helpers/campaign-product.js";
import { jobDelays, sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, written } from "../helpers/engine-leads.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient, sessionFor, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { recordOutcome } = await import("../../src/engine/outcomes.js");
const { setLeadStatus } = await import("../../src/engine/set-status.js");
const { prisma, repositories } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);
const PICKS = SettableLeadStatusSchema.options;
const STEPS: readonly SettableLeadStatus[] = ["ready", "contacted", "replied", "meeting", "won"];
const READY = {
  channel: "direct",
  messages: { direct: written("Hi Robin") },
  status: "ready",
} satisfies LeadSeed["lead"];
const NOTHING_SENT = { sentChannel: null, sentText: null };
const NOT_REJECTED = { rejectionCode: null, rejectionReason: null };

let organization: OrganizationRoster;
let product: Subscriber;

async function seedProduct({ organizationId }: OrganizationRoster): Promise<Subscriber> {
  return createProduct({
    organizationId,
    url: `https://${organizationId}.example`,
    name: "Acme",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
  });
}

async function putStatus(
  leadId: string,
  status: unknown,
  user = organization.member,
  { organizationId } = organization,
) {
  return web(user, "PUT", `/organizations/${organizationId}/leads/${leadId}/status`, { status });
}

async function pick(leadId: string, ...statuses: SettableLeadStatus[]) {
  const answers = [];

  for (const status of statuses) {
    const response = await putStatus(leadId, status);
    expect(response.status).toBe(httpStatus.OK);
    answers.push(LeadResponseSchema.parse(await response.json()).data);
  }

  return answers.at(-1);
}

async function storedLead(id: string) {
  return prisma.lead.findUniqueOrThrow({ where: { id } });
}

async function eventsOf(leadId: string) {
  const events = await prisma.leadEvent.findMany({
    where: { leadId },
    orderBy: { createdAt: "asc" },
  });

  return events.map(({ type }) => type);
}

async function reported({ organizationId } = organization) {
  const { totals } = await repositories.leadReport.countOutcomes({
    foundAfter: new Date(0),
    organizationId,
    searchLimit: 1,
  });

  return totals;
}

function overlapNextUpdate(otherChange: () => Promise<unknown>): void {
  const update = repositories.lead.updateIfOutcomeUnchanged.bind(repositories.lead);

  vi.spyOn(repositories.lead, "updateIfOutcomeUnchanged").mockImplementationOnce(
    async (...input) => {
      await otherChange();
      return update(...input);
    },
  );
}

beforeEach(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  organization = await seedPaidOrganization();
  product = await seedProduct(organization);
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("setting the status of a lead (integration)", () => {
  it("moves a lead forward over a skipped step, and keeps what was sent", async () => {
    const { id } = await seedLead(product, { lead: READY });

    const lead = await pick(id, "replied");

    expect(lead).toMatchObject({ id, messages: [{ sent: true }], status: "replied" });
    await expect(storedLead(id)).resolves.toMatchObject({
      sentChannel: "direct",
      sentText: "Hi Robin",
    });
    await expect(eventsOf(id)).resolves.toEqual(["replied"]);
    await expect(reported()).resolves.toMatchObject({ contacted: 1, meetings: 0, replied: 1 });
    expect(sentJobs).toEqual([]);
  });

  it("changes the lead of a paused campaign like any other, and leaves its place alone", async () => {
    const paused = await addCampaign(product, { name: "Dental clinics", status: "paused" });
    const { id } = await seedLead(paused, { lead: READY });

    const lead = await pick(id, "contacted", "replied");

    expect(lead).toMatchObject({ campaign: { name: "Dental clinics" }, status: "replied" });
    await expect(storedLead(id)).resolves.toMatchObject({
      campaignId: paused.campaignId,
      topScore: 80,
    });
  });

  it("moves a lead back, and the report no longer counts the steps after it", async () => {
    const { id } = await seedLead(product, { lead: READY });
    await pick(id, "contacted", "replied", "meeting");
    await expect(reported()).resolves.toMatchObject({ contacted: 1, meetings: 1, replied: 1 });

    const lead = await pick(id, "contacted");

    expect(lead).toMatchObject({ messages: [{ sent: true }], status: "contacted" });
    await expect(eventsOf(id)).resolves.toEqual(["contacted"]);
    await expect(reported()).resolves.toMatchObject({ contacted: 1, meetings: 0, replied: 0 });
    expect(sentJobs).toEqual([]);
  });

  it("records a step that was skipped once a lead is moved back to it", async () => {
    const { id } = await seedLead(product, { lead: READY });
    await pick(id, "won", "replied");
    await expect(eventsOf(id)).resolves.toEqual(["replied"]);

    await pick(id, "rejected");
    const path = `/organizations/${organization.organizationId}/leads/${id}/rejection`;
    const response = await web(organization.member, "DELETE", path);

    expect(LeadResponseSchema.parse(await response.json()).data.status).toBe("replied");
  });

  it("clears what was sent when a lead is ready again", async () => {
    const { id } = await seedLead(product, { lead: READY });
    await pick(id, "contacted", "won");

    const lead = await pick(id, "ready");

    expect(lead).toMatchObject({ messages: [{ sent: false }], status: "ready" });
    await expect(storedLead(id)).resolves.toMatchObject({ ...NOTHING_SENT, ...NOT_REJECTED });
    await expect(eventsOf(id)).resolves.toEqual(["ready"]);
    await expect(reported()).resolves.toMatchObject({ contacted: 0, won: 0 });
  });

  it.each([
    { events: ["contacted"], picked: "contacted", sentText: "Hi Robin" },
    { events: ["contacted", "meeting"], picked: "meeting", sentText: "Hi Robin" },
    { events: ["ready"], picked: "ready", sentText: null },
  ] as const)(
    "takes a rejection back when a contacted lead becomes $picked, and learns from it again",
    async ({ events, picked, sentText }) => {
      const { id } = await seedLead(product, { lead: READY });
      await pick(id, "contacted", "rejected");
      await prisma.lead.update({
        where: { id },
        data: { rejectionCode: "wrong_role", rejectionReason: "Too small" },
      });

      await pick(id, picked);

      await expect(storedLead(id)).resolves.toMatchObject({
        ...NOT_REJECTED,
        sentText,
        status: picked,
      });
      await expect(eventsOf(id)).resolves.toEqual(events);
      await expect(reported()).resolves.toMatchObject({ rejected: 0 });
      expect(sentJobs).toEqual([{ type: "rejection.changed", leadId: id }]);
      expect(sentJobs.map((job) => jobDelays.get(job))).toEqual([10]);
    },
  );

  it.each([
    { jobs: ["rejection.changed", "lead.enrich"], outcome: "rejected" },
    { jobs: ["lead.enrich"], outcome: "won" },
  ] as const)(
    "prepares a lead that was $outcome before it was ready, instead of calling it ready",
    async ({ jobs, outcome }) => {
      const { id } = await seedLead(product, { lead: { messages: {}, status: "new" } });
      await recordOutcome(organization.organizationId, { leadId: id, outcome });

      await expect(pick(id, "ready")).resolves.toMatchObject({ status: "new" });

      await expect(storedLead(id)).resolves.toMatchObject({
        ...NOTHING_SENT,
        ...NOT_REJECTED,
        status: "new",
      });
      await expect(eventsOf(id)).resolves.toEqual([]);
      expect(sentJobs).toEqual(jobs.map((type) => ({ type, leadId: id })));
      expect(sentJobs.map((job) => jobDelays.get(job))).toEqual(jobs.map(() => 10));
    },
  );

  it("calls a rejected lead ready again when it was ready before its message was written", async () => {
    const { id } = await seedLead(product, { lead: { messages: {}, status: "ready" } });
    await repositories.leadEvent.append({
      organizationId: organization.organizationId,
      leadId: id,
      type: "ready",
    });

    await expect(pick(id, "rejected", "ready")).resolves.toMatchObject({ status: "ready" });

    await expect(eventsOf(id)).resolves.toEqual(["ready"]);
    expect(sentJobs).toEqual([{ type: "rejection.changed", leadId: id }]);
  });

  it.each([{ rejectionCode: "wrong_role" }, { rejectionReason: "A student" }] as const)(
    "keeps the reason a colleague gave when a rejected lead is rejected again: %o",
    async (reason) => {
      const { id } = await seedLead(product, { lead: { ...READY, ...reason, status: "rejected" } });
      const before = await storedLead(id);

      await expect(pick(id, "rejected")).resolves.toMatchObject({ ...reason, status: "rejected" });

      await expect(storedLead(id)).resolves.toEqual(before);
      expect(sentJobs).toEqual([]);
    },
  );

  it.each(PICKS)("changes nothing when a lead is already %s", async (status) => {
    const { id } = await seedLead(product, { lead: { ...READY, status } });
    const before = await storedLead(id);

    await pick(id, status);

    await expect(storedLead(id)).resolves.toEqual(before);
    await expect(eventsOf(id)).resolves.toEqual([]);
  });

  it.each(["new", "hidden"] as const)("refuses a lead that Huglead keeps %s", async (status) => {
    const { id } = await seedLead(product, { lead: { ...READY, status } });
    const before = await storedLead(id);

    for (const picked of PICKS) {
      const response = await putStatus(id, picked);

      expect(response.status).toBe(httpStatus.CONFLICT);
      await expect(response.json()).resolves.toMatchObject({ message: errors.CONFLICT });
    }

    await expect(storedLead(id)).resolves.toEqual(before);
    await expect(eventsOf(id)).resolves.toEqual([]);
    expect(sentJobs).toEqual([]);
  });

  it.each(["new", "hidden", "lost", null, undefined])(
    "takes no request for the status %s",
    async (status) => {
      const { id } = await seedLead(product, { lead: READY });

      expect((await putStatus(id, status)).status).toBe(httpStatus.BAD_REQUEST);
      await expect(storedLead(id)).resolves.toMatchObject({ status: "ready" });
    },
  );

  it.each([
    { from: "ready", other: "won", picked: "contacted" },
    { from: "won", other: "rejected", picked: "replied" },
    { from: "contacted", other: "ready", picked: "meeting" },
    { from: "meeting", other: "contacted", picked: "rejected" },
  ] as const)(
    "lets the later of two overlapping picks win: $picked over $other",
    async ({ from, other, picked }) => {
      const { id } = await seedLead(product, { lead: { ...READY, status: from } });
      overlapNextUpdate(async () => setLeadStatus(organization.organizationId, id, other));

      await expect(pick(id, picked)).resolves.toMatchObject({ status: picked });

      const reached = Math.max(STEPS.indexOf(picked === "rejected" ? other : picked), 0);
      await expect(reported()).resolves.toMatchObject({
        contacted: Number(reached >= 1),
        replied: Number(reached >= 2),
        meetings: Number(reached >= 3),
        won: Number(reached >= 4),
      });
    },
  );

  it("gives up instead of claiming a change it could not store in 3 tries", async () => {
    const { id } = await seedLead(product, { lead: { ...READY, status: "won" } });
    const update = vi.spyOn(repositories.lead, "updateIfOutcomeUnchanged").mockResolvedValue(false);

    await expect(setLeadStatus(organization.organizationId, id, "ready")).rejects.toThrow(
      "kept changing",
    );
    expect(update).toHaveBeenCalledTimes(3);
  });

  it("ends on the last pick and reports only what is true, whatever was picked before", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...PICKS), { maxLength: 8, minLength: 1 }),
        async (picks) => {
          await prisma.lead.deleteMany({ where: { productId: product.id } });
          const { id } = await seedLead(product, { lead: READY });
          let reached = 0;

          for (const picked of picks) {
            await setLeadStatus(organization.organizationId, id, picked);
            reached = picked === "rejected" ? reached : STEPS.indexOf(picked);
          }

          const lead = await storedLead(id);
          const isLeft = reached === 0;
          expect(lead.status).toBe(picks.at(-1));
          expect(lead.sentText).toBe(isLeft ? null : "Hi Robin");
          await expect(reported()).resolves.toEqual({
            found: 1,
            contacted: Number(reached >= 1),
            replied: Number(reached >= 2),
            meetings: Number(reached >= 3),
            won: Number(reached >= 4),
            rejected: Number(lead.status === "rejected"),
          });
        },
      ),
      { numRuns: 25 },
    );
  }, 60_000);
});

describe("who may set the status of a lead (integration)", () => {
  it("changes a status only for a member of the paying organization that has the lead", async () => {
    const unpaid = await seedPaidOrganization();
    const stranger = await seedPaidOrganization();
    const unpaidProduct = await seedProduct(unpaid);
    await endPlan(unpaid);
    await prisma.organizationMember.deleteMany({ where: { userId: stranger.member.id } });
    const owners = {
      paid: { organization, product },
      unpaid: { organization: unpaid, product: unpaidProduct },
    };

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("paid", "unpaid"),
        fc.constantFrom("admin", "former member", "member", "owner", "signed out", "stranger"),
        fc.constantFrom(...PICKS),
        fc.constantFrom(...PICKS),
        async (plan, caller, from, picked) => {
          const target = owners[plan];
          const { id } = await seedLead(target.product, { lead: { ...READY, status: from } });
          const before = await storedLead(id);
          const people: Record<typeof caller, SessionTestUser | null> = {
            ...target.organization,
            "former member": stranger.member,
            "signed out": null,
            stranger: stranger.owner,
          };
          const user = people[caller];
          mockGetSession.mockResolvedValue(user === null ? null : sessionFor(user));

          const response = await app.request(
            `/api/organizations/${target.organization.organizationId}/leads/${id}/status`,
            {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ status: picked }),
            },
          );

          const isMember = caller === "admin" || caller === "member" || caller === "owner";
          const refusal = isMember ? httpStatus.PAYMENT_REQUIRED : httpStatus.NOT_FOUND;
          const mayDecide = isMember && plan === "paid";
          const after = await storedLead(id);

          if (mayDecide) {
            expect(response.status).toBe(httpStatus.OK);
            expect(after.status).toBe(picked);
          } else {
            expect(response.status).toBe(user === null ? httpStatus.UNAUTHORIZED : refusal);
            expect(after).toEqual(before);
            await expect(eventsOf(id)).resolves.toEqual([]);
          }
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);
});
