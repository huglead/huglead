import type { LeadEventType } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  LeadReportRepository,
  type OutcomeReport,
} from "../../src/repositories/lead-report.repository.js";
import {
  seedLead,
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSignal,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const SINCE = new Date("2026-06-01T00:00:00.000Z");
const PERIOD = { foundAfter: SINCE, organizationId: "t_1" };
const OWNER = { organizationId: "t_1", productId: "p_1" };
const NOTHING = { found: 0, contacted: 0, replied: 0, meetings: 0, won: 0, rejected: 0 };

interface FoundLead extends Partial<Omit<Prisma.LeadUncheckedCreateInput, "events">> {
  events?: readonly LeadEventType[];
  grade?: Partial<Prisma.SignalGradeUncheckedCreateInput>;
  signal?: Partial<Prisma.SignalUncheckedCreateInput>;
}

function reports(): LeadReportRepository {
  return new LeadReportRepository(d1.client);
}

async function countOutcomes(organizationId = "t_1", searchLimit = 20): Promise<OutcomeReport> {
  return reports().countOutcomes({ foundAfter: SINCE, organizationId, searchLimit });
}

async function seedFound(
  id: string,
  { events = [], grade, signal, ...data }: FoundLead = {},
  { productId, organizationId } = { organizationId: "t_1", productId: "p_1" },
): Promise<void> {
  const signalId = `s_${id}`;
  await seedSignal(d1.client, signalId, signal);
  await seedLead(
    d1.client,
    id,
    { productId, organizationId },
    { createdAt: SINCE, topSignalId: signalId, ...data },
  );
  await d1.client.signalGrade.create({
    data: { campaignId: productId, leadId: id, productId, signalId, organizationId, ...grade },
  });
  await d1.client.leadEvent.createMany({
    data: events.map((type) => ({ organizationId, leadId: id, type })),
  });
}

beforeEach(async () => {
  await seedOrganization(d1.client, "t_1");
  await seedOrganization(d1.client, "t_2");
  await seedProduct(d1.client, "p_1", "t_1");
  await seedProduct(d1.client, "p_2", "t_2");
});

describe("LeadReportRepository.countOutcomes on D1", () => {
  it.each<[string, FoundLead, Partial<typeof NOTHING>]>([
    ["a new lead", { events: ["created", "ready", "note"] }, {}],
    ["a contacted lead", { status: "contacted" }, { contacted: 1 }],
    ["a won lead", { status: "won" }, { contacted: 1, replied: 1, meetings: 1, won: 1 }],
    ["a rejected lead nobody wrote to", { status: "rejected" }, { rejected: 1 }],
    [
      "a rejected lead with a channel",
      { status: "rejected", sentChannel: "email" },
      { contacted: 1, rejected: 1 },
    ],
    [
      "a lead rejected after its meeting",
      { status: "rejected", events: ["contacted", "meeting", "rejected"] },
      { contacted: 1, replied: 1, meetings: 1, rejected: 1 },
    ],
    [
      "a lead whose event was lost",
      { status: "replied", events: ["contacted"] },
      { contacted: 1, replied: 1 },
    ],
  ])("counts %s for every step it reached", async (_name, lead, counts) => {
    await seedFound("l_1", lead);

    const { totals } = await countOutcomes();

    expect(totals).toEqual({ ...NOTHING, found: 1, ...counts });
  });

  it("covers the leads found since the date, of one organization", async () => {
    await seedOrganization(d1.client, "t_none");
    await seedFound("l_1", { status: "won", sentChannel: "reply" });
    await seedFound("l_before", { status: "won", createdAt: new Date(SINCE.getTime() - 1) });
    await seedFound("l_hidden", { status: "hidden" });
    await seedFound(
      "l_organization",
      { status: "won" },
      { organizationId: "t_2", productId: "p_2" },
    );

    await expect(countOutcomes()).resolves.toMatchObject({
      totals: { found: 1, won: 1 },
      bySignal: [{ found: 1 }],
      byChannel: [{ channel: "reply", contacted: 1 }],
    });
    await expect(countOutcomes("t_none")).resolves.toEqual({
      totals: NOTHING,
      bySignal: [],
      bySearch: [],
      byChannel: [],
    });
  });

  it("groups by the top signal, its search and the channel, the most replies first", async () => {
    const rival = { type: "phrase", phrase: "alternative to rival" };
    const competitor = {
      type: "competitor",
      domain: "rival.example",
      linkedinUrl: "https://linkedin.com/company/rival",
    };
    await seedQuery(d1.client, "q_asking", { spec: rival });
    await seedQuery(d1.client, "q_complaining", { kind: "complaining", spec: rival });
    await seedQuery(d1.client, "q_rival", {
      source: "linkedin",
      kind: "engaging",
      spec: competitor,
    });
    const linkedin = { source: "linkedin", kind: "engaging" } as const;
    await seedFound("l_1", { grade: { queryId: "q_asking" } });
    await seedFound("l_2", {
      status: "contacted",
      sentChannel: "reply",
      grade: { kind: "complaining", queryId: "q_complaining" },
    });
    await seedFound("l_3", {
      status: "replied",
      sentChannel: "direct",
      signal: linkedin,
      grade: { queryId: "q_rival" },
    });
    await seedFound("l_4", { status: "contacted", grade: { queryId: null } });
    await seedFound("l_5", { status: "contacted", sentChannel: "reply", topSignalId: null });

    const report = await countOutcomes();

    expect(report).toEqual({
      totals: { ...NOTHING, found: 5, contacted: 4, replied: 1 },
      bySignal: [
        { ...NOTHING, source: "linkedin", kind: "engaging", found: 1, contacted: 1, replied: 1 },
        { ...NOTHING, source: "reddit", kind: "asking", found: 2, contacted: 1 },
        { ...NOTHING, source: "reddit", kind: "complaining", found: 1, contacted: 1 },
      ],
      bySearch: [
        { ...NOTHING, source: "linkedin", spec: competitor, found: 1, contacted: 1, replied: 1 },
        { ...NOTHING, source: "reddit", spec: rival, found: 2, contacted: 1 },
      ],
      byChannel: [
        { channel: "direct", contacted: 1, replied: 1, meetings: 0, won: 0 },
        { channel: "reply", contacted: 2, replied: 0, meetings: 0, won: 0 },
        { channel: null, contacted: 1, replied: 0, meetings: 0, won: 0 },
      ],
    });
    await expect(countOutcomes(undefined, 1)).resolves.toMatchObject({
      bySearch: [{ spec: competitor }],
    });
  });

  it("counts a post that two campaigns graded once, by the grade of the lead's campaign", async () => {
    await d1.client.campaign.create({ data: { ...OWNER, id: "c_2", name: "Second" } });
    const first = { type: "phrase", phrase: "first search" };
    const second = { type: "phrase", phrase: "second search" };
    await seedQuery(d1.client, "q_first", { spec: first });
    await seedQuery(d1.client, "q_second", { spec: second });
    await seedFound("l_first", {
      campaignId: null,
      grade: { campaignId: null, queryId: "q_first" },
    });
    await seedFound("l_second", { campaignId: "c_2", grade: { queryId: "q_first" } });

    for (const signalId of ["s_l_first", "s_l_second"]) {
      await d1.client.signalGrade.create({
        data: { ...OWNER, campaignId: "c_2", kind: "complaining", queryId: "q_second", signalId },
      });
    }

    const { bySearch, bySignal, totals } = await countOutcomes();

    expect(totals).toMatchObject({ found: 2 });
    expect(bySignal.map(({ found, kind }) => [kind, found])).toEqual([
      ["asking", 1],
      ["complaining", 1],
    ]);
    expect(bySearch.map(({ found, spec }) => [spec, found])).toEqual([
      [first, 1],
      [second, 1],
    ]);
  });

  it("covers one campaign in every part, a lead that names none being of the first", async () => {
    await d1.client.campaign.create({ data: { ...OWNER, id: "c_2", name: "Second" } });
    await seedQuery(d1.client, "q_first", { spec: { type: "phrase", phrase: "first search" } });
    await seedQuery(d1.client, "q_second", { spec: { type: "phrase", phrase: "second search" } });
    const sent = { sentText: "Hi", status: "contacted" } as const;
    await seedFound("l_first", {
      ...sent,
      campaignId: null,
      sentChannel: "email",
      grade: { campaignId: null, queryId: "q_first" },
    });
    await seedFound("l_second", {
      ...sent,
      campaignId: "c_2",
      sentChannel: "reply",
      grade: { campaignId: "c_2", kind: "complaining", queryId: "q_second" },
    });
    const read = async (campaignId: string) => {
      const period = { ...PERIOD, campaignId };
      const report = await reports().countOutcomes({ ...period, searchLimit: 20 });
      const messages = await reports().listSentMessages({ ...period, limit: 5, replied: false });

      return {
        channels: report.byChannel.map(({ channel }) => channel),
        found: report.totals.found,
        kinds: report.bySignal.map(({ kind }) => kind),
        messages: messages.map(({ leadId }) => leadId),
        searches: report.bySearch.map(({ spec }) => spec),
      };
    };

    await expect(read("p_1")).resolves.toEqual({
      channels: ["email"],
      found: 1,
      kinds: ["asking"],
      messages: ["l_first"],
      searches: [{ type: "phrase", phrase: "first search" }],
    });
    await expect(read("c_2")).resolves.toEqual({
      channels: ["reply"],
      found: 1,
      kinds: ["complaining"],
      messages: ["l_second"],
      searches: [{ type: "phrase", phrase: "second search" }],
    });
  });
});

describe("LeadReportRepository.countOutcomesByCampaign on D1", () => {
  it("counts each campaign's leads found since the date, the most replies first", async () => {
    await d1.client.campaign.create({ data: { ...OWNER, id: "c_2", name: "Second" } });
    await d1.client.campaign.create({ data: { ...OWNER, id: "c_3", name: "Without leads" } });
    await seedFound("l_1");
    await seedFound("l_none", { campaignId: null, status: "contacted" });
    await seedFound("l_2", { campaignId: "c_2", status: "meeting" });
    await seedFound("l_hidden", { campaignId: "c_2", status: "hidden" });
    await seedFound("l_before", { campaignId: "c_3", createdAt: new Date(SINCE.getTime() - 1) });
    await seedFound("l_other", { status: "won" }, { organizationId: "t_2", productId: "p_2" });

    await expect(reports().countOutcomesByCampaign(PERIOD)).resolves.toEqual([
      { ...NOTHING, campaignId: "c_2", found: 1, contacted: 1, replied: 1, meetings: 1 },
      { ...NOTHING, campaignId: "p_1", found: 2, contacted: 1 },
    ]);
  });
});

describe("LeadReportRepository.listSentMessages on D1", () => {
  it("lists the latest messages sent, apart by whether a reply came", async () => {
    const changed = (day: number) => ({
      sentText: `Sent on day ${String(day)}`,
      statusChangedAt: new Date(Date.UTC(2026, 5, day)),
    });
    await seedFound("l_old", { ...changed(1), status: "contacted" });
    await seedFound("l_new", { ...changed(3), status: "contacted", sentChannel: "reply" });
    await seedFound("l_no", { ...changed(2), status: "rejected", sentChannel: "email" });
    await seedFound("l_won", { ...changed(4), status: "won", sentChannel: "direct" });
    await seedFound("l_untold", { status: "replied", sentChannel: "direct" });
    await seedFound(
      "l_organization",
      { ...changed(5), status: "won" },
      { organizationId: "t_2", productId: "p_2" },
    );

    const withReply = await reports().listSentMessages({ ...PERIOD, limit: 5, replied: true });
    const without = await reports().listSentMessages({ ...PERIOD, limit: 2, replied: false });
    const rest = await reports().listSentMessages({ ...PERIOD, limit: 5, replied: false });

    expect(withReply).toEqual([{ leadId: "l_won", channel: "direct", text: "Sent on day 4" }]);
    expect(without).toEqual([
      { leadId: "l_new", channel: "reply", text: "Sent on day 3" },
      { leadId: "l_no", channel: "email", text: "Sent on day 2" },
    ]);
    expect(rest.at(-1)).toEqual({ leadId: "l_old", channel: null, text: "Sent on day 1" });
  });
});
