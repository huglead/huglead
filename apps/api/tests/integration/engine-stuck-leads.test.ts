import { prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import type { LeadSeed } from "../helpers/engine-leads.js";

const { mockReportMessage } = vi.hoisted(() => ({ mockReportMessage: vi.fn() }));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportMessage: mockReportMessage,
}));

const { sendStuckLeads } = await import("../../src/engine/stuck-leads.js");
const { seedLead, seedTemplates, storedLead } = await import("../helpers/engine-leads.js");
const { resetEngine, seedSubscriber } = await import("../helpers/engine-source.js");

const FOUND_AT = new Date("2026-12-25T15:34:00.000Z");
const TRIED_AT = new Date("2026-12-25T15:36:00.000Z");
const LATER = new Date("2026-12-25T18:00:00.000Z");

async function seedStuck(lead: LeadSeed["lead"] = {}) {
  const product = await seedSubscriber("acme");
  await seedTemplates(product);

  return seedLead(product, {
    lead: { createdAt: FOUND_AT, statusChangedAt: FOUND_AT, updatedAt: TRIED_AT, ...lead },
  });
}

beforeEach(async () => {
  mockReportMessage.mockClear();
  await resetEngine();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("leads nobody finished looking up on D1 (integration)", () => {
  it("looks them up again once an hour at most, and reports how many there are", async () => {
    const { id: leadId } = await seedStuck();

    await sendStuckLeads(LATER);
    await sendStuckLeads(new Date(LATER.getTime() + time.FIVE_MINUTES));

    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId }]);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { leadIds: [leadId], oldest: FOUND_AT },
    });
  });

  it("never touches a ready lead without a message", async () => {
    const lead = await seedStuck({ status: "ready" });

    await sendStuckLeads(LATER);

    expect(sentJobs).toEqual([]);
    await expect(storedLead(lead.id)).resolves.toEqual(lead);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });
});
