import {
  foundLeadStatuses,
  LeadMessageStateSchema,
  LeadRelationSchema,
  LeadStatusSchema,
  ShownLeadStatusSchema,
  SignalSourceSchema,
  type LeadMessage,
  type LeadMessages,
  type LeadStatus,
} from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import assert from "node:assert/strict";
import { beforeEach, describe, expect, it } from "vitest";
import { D1_MAX_BOUND_PARAMETERS } from "../../src/d1-columns.js";
import {
  LeadRepository,
  type LeadPageInput,
  type LeadUpsert,
  type MessageRecipient,
  type RecheckScope,
} from "../../src/repositories/lead.repository.js";
import {
  pick,
  seedLead,
  seedOrganization,
  seedPerson,
  seedProduct,
  seedSignal,
  seedSubscription,
} from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;

const ADA = "https://forum.example/user/ada";
const OWNER = { campaignId: "p_1", organizationId: "t_1", productId: "p_1" };
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");
const FOUND = {
  ...OWNER,
  accountLimit: null,
  personKey: ADA,
  topScore: 75,
  topSignalId: "s_1",
} satisfies LeadUpsert;
const DRAFT: LeadMessages = {
  direct: { subject: null, text: "Invented draft", templateVersion: 1 },
};

const message: fc.Arbitrary<LeadMessage> = fc.record({
  subject: fc.option(fc.string({ unit: "binary", maxLength: 30 }), { nil: null }),
  text: fc.string({ unit: "binary", minLength: 1, maxLength: 60 }),
  templateVersion: fc.integer({ min: 1 }),
});
const messages: fc.Arbitrary<LeadMessages> = fc.record(
  { reply: message, direct: message, email: message },
  { requiredKeys: [] },
);

function leads(): LeadRepository {
  return new LeadRepository(d1.client);
}

async function seedOwnLead(
  id: string,
  data: Partial<Prisma.LeadUncheckedCreateInput> = {},
): Promise<void> {
  await seedLead(d1.client, id, OWNER, data);
}

function writtenFor(id: string, recipient: Partial<MessageRecipient> = {}): MessageRecipient {
  return {
    campaignId: "p_1",
    contactPersonId: null,
    editedName: null,
    id,
    personId: null,
    ...recipient,
  };
}

function idsOf(rows: readonly { id: string }[]): string[] {
  return rows.map(({ id }) => id);
}

async function seedSecondCampaign(): Promise<void> {
  await d1.client.campaign.create({
    data: { id: "c_2", name: "Second", organizationId: "t_1", productId: "p_1" },
  });
}

beforeEach(async () => {
  await seedOrganization(d1.client, "t_1");
  await seedOrganization(d1.client, "t_2");
  await seedProduct(d1.client, "p_1", "t_1");
  await seedProduct(d1.client, "p_2", "t_2");
  await seedSignal(d1.client, "s_1");
  await seedSignal(d1.client, "s_2");
});

describe("LeadRepository.listPostTexts on D1", () => {
  it("lists every post of a product's latest leads, oldest lead first", async () => {
    const texts = {
      s_3: "Late payers\n\nAny tips?",
      s_4: "Late payers",
      s_5: "Late payers a month before",
      s_6: "Late payers\n\nOf another product",
      s_7: "Late payers\n\nBehind the top post",
    };

    for (const [id, text] of Object.entries(texts)) {
      await seedSignal(d1.client, id, { text });
    }

    await seedOwnLead("l_new", { personKey: ADA, topSignalId: "s_3" });
    await seedOwnLead("l_old", { createdAt: LONG_AGO, topSignalId: "s_4" });
    await seedOwnLead("l_before", {
      createdAt: new Date(LONG_AGO.getTime() - 1),
      topSignalId: "s_5",
    });
    await seedOwnLead("l_none", { topSignalId: null });
    await d1.client.signalGrade.create({ data: { ...OWNER, leadId: "l_old", signalId: "s_7" } });
    await seedLead(
      d1.client,
      "l_foreign",
      { organizationId: "t_2", productId: "p_2" },
      { topSignalId: "s_6" },
    );

    const listed = await leads().listPostTexts({ foundSince: LONG_AGO, productId: "p_1" });
    const post = { kind: "asking", source: "reddit" };
    const old = { ...post, leadId: "l_old", personKey: "reddit:l_old" };

    expect(listed).toHaveLength(3);
    expect(listed.slice(0, 2)).toEqual(
      expect.arrayContaining([
        { ...old, text: texts.s_4 },
        { ...old, text: texts.s_7 },
      ]),
    );
    expect(listed[2]).toEqual({ ...post, leadId: "l_new", personKey: ADA, text: texts.s_3 });
  });
});

describe("LeadRepository.upsertForPerson on D1", () => {
  it("keeps one lead per product and person, with the higher score and its signal", async () => {
    const results = await Promise.all([
      leads().upsertForPerson(FOUND),
      leads().upsertForPerson({ ...FOUND, topScore: 90, topSignalId: "s_2" }),
    ]);
    const elsewhere = await leads().upsertForPerson({
      ...FOUND,
      campaignId: "p_2",
      organizationId: "t_2",
      productId: "p_2",
    });
    const weaker = await leads().upsertForPerson({ ...FOUND, topScore: 89 });

    expect(results.map((result) => result?.created).toSorted()).toEqual([false, true]);
    expect(elsewhere).toMatchObject({ created: true, lead: { topScore: 75, topSignalId: "s_1" } });
    expect(weaker).toMatchObject({
      created: false,
      lead: { status: "new", messages: {}, personId: null, topScore: 90, topSignalId: "s_2" },
    });
    await expect(d1.client.lead.count({ where: { productId: "p_1" } })).resolves.toBe(1);
  });

  it("stores the campaign that found the lead, and reads one stored without it as of the first", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_before", { campaignId: null });

    const found = await leads().upsertForPerson({ ...FOUND, campaignId: "c_2" });
    const again = await leads().upsertForPerson(FOUND);

    expect(found).toMatchObject({ created: true, lead: { campaignId: "c_2", productId: "p_1" } });
    expect(again).toMatchObject({
      created: false,
      lead: { id: found?.lead.id, campaignId: "c_2" },
      moved: false,
    });
    await expect(leads().findById("l_before")).resolves.toMatchObject({ campaignId: "p_1" });
  });

  it("raises the score of a lead already worked on without touching the work or the signal behind it", async () => {
    await seedPerson(d1.client, "ada", { profileUrl: ADA });
    const worked = {
      personKey: ADA,
      personId: "ada",
      status: "contacted",
      statusChangedAt: LONG_AGO,
      messages: DRAFT,
      topSignalId: "s_1",
    } as const;
    await seedOwnLead("l_1", { ...worked, topScore: 75 });

    await expect(
      leads().upsertForPerson({ ...FOUND, topScore: 76, topSignalId: "s_2" }),
    ).resolves.toMatchObject({ lead: { ...worked, id: "l_1", topScore: 76 } });
  });

  it("moves a hidden lead to a better signal and keeps it hidden", async () => {
    const hidden = { personKey: ADA, status: "hidden", statusChangedAt: LONG_AGO } as const;
    await seedOwnLead("l_1", { ...hidden, topScore: 75, topSignalId: "s_1" });

    await leads().saveKeys([{ id: "l_1", companyKey: null, contactKey: "ada", searchKey: "ada" }], {
      keysAt: LONG_AGO,
      keysVersion: 1,
    });

    await leads().upsertForPerson({ ...FOUND, topScore: 90, topSignalId: "s_2" });

    await expect(leads().upsertForPerson({ ...FOUND, topScore: 89 })).resolves.toMatchObject({
      lead: { ...hidden, id: "l_1", keysAt: null, topScore: 90, topSignalId: "s_2" },
    });
  });

  it.each([
    ["a new lead with a lower score", "new", 90, true],
    ["a new lead with the same score", "new", 80, false],
    ["a new lead with a higher score", "new", 79, false],
    ["a hidden lead with a lower score", "hidden", 90, true],
    ["a hidden lead with a higher score", "hidden", 71, true],
    ["a ready lead", "ready", 90, false],
    ["a contacted lead", "contacted", 90, false],
    ["a rejected lead", "rejected", 90, false],
  ] as const)(
    "for %s in another campaign, takes it or leaves it as it is",
    async (_name, status, topScore, isTaken) => {
      await seedSecondCampaign();
      const before = { campaignId: null, topScore: 80, topSignalId: "s_1" };
      const dates = { keysAt: LONG_AGO, statusChangedAt: LONG_AGO };
      await seedOwnLead("l_1", { ...before, ...dates, personKey: ADA, status });

      const found = { campaignId: "c_2", topScore, topSignalId: "s_2" };
      const upserted = await leads().upsertForPerson({ ...FOUND, ...found });

      expect(upserted).toMatchObject({ created: false, moved: isTaken });
      const wasHidden = status === "hidden";
      expect(upserted?.lead.statusChangedAt.getTime() === LONG_AGO.getTime()).toBe(!wasHidden);
      await expect(d1.client.lead.findMany({ where: { personKey: ADA } })).resolves.toMatchObject([
        isTaken
          ? { ...found, id: "l_1", keysAt: null, status: "new" }
          : { ...before, ...dates, id: "l_1", status },
      ]);
    },
  );

  it("takes a lead from another campaign at the lead limit too, which lets no new person in", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_1", { personKey: ADA, topScore: 75 });
    const found = { ...FOUND, accountLimit: 1, campaignId: "c_2", topScore: 90 };

    await expect(leads().upsertForPerson(found)).resolves.toMatchObject({
      created: false,
      lead: { campaignId: "c_2", id: "l_1", topScore: 90 },
      moved: true,
    });
    await expect(
      leads().upsertForPerson({ ...found, personKey: "https://forum.example/user/bo" }),
    ).resolves.toBeNull();
  });

  it("keeps the best score when another campaign takes the lead between two of its statements", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_1", { campaignId: "c_2", personKey: ADA, topScore: 70 });
    let written = 0;

    const upserted = await leads().upsertForPerson(
      { ...FOUND, campaignId: "c_2", topScore: 90, topSignalId: "s_2" },
      {
        $executeRaw: async (query) => {
          const changed = await d1.client.$executeRaw(query);
          written += 1;

          if (written === 2) {
            await leads().upsertForPerson({ ...FOUND, topScore: 80 });
          }

          return changed;
        },
        $queryRaw: async <T>(query: Prisma.Sql) => d1.client.$queryRaw<T>(query),
        lead: d1.client.lead,
      },
    );

    expect(upserted).toMatchObject({
      lead: { campaignId: "c_2", topScore: 90, topSignalId: "s_2" },
      moved: true,
    });
  });
});

describe("LeadRepository places on D1", () => {
  const PLACE = { campaignId: "c_2", topScore: 90, topSignalId: "s_2" };

  beforeEach(seedSecondCampaign);

  it("moves one lead that another campaign has, and only while it is looked up or hidden", async () => {
    await seedOwnLead("l_hidden", { status: "hidden", topScore: 95 });
    await seedOwnLead("l_ready", { status: "ready", topScore: 75 });

    await expect(leads().moveToCampaign("l_hidden", PLACE)).resolves.toBe(true);
    await expect(leads().moveToCampaign("l_hidden", PLACE)).resolves.toBe(false);
    await expect(leads().moveToCampaign("l_ready", PLACE)).resolves.toBe(false);

    await expect(leads().findById("l_hidden")).resolves.toMatchObject({ ...PLACE, status: "new" });
    await expect(leads().findById("l_ready")).resolves.toMatchObject({
      campaignId: "p_1",
      topScore: 75,
    });
  });

  it("leaves a lead where it is once a sequence has it", async () => {
    await seedOwnLead("l_1", { status: "hidden" });
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_1", enteredAt: LONG_AGO, leadId: "l_1", outcome: "stopped" },
    });

    await expect(leads().moveToCampaign("l_1", PLACE)).resolves.toBe(false);
  });

  it("keeps every contact detail and search of a lead that it moves", async () => {
    const stored = async () => d1.client.lead.findUniqueOrThrow({ where: { id: "l_1" } });
    await seedPerson(d1.client, "author");
    await seedPerson(d1.client, "found");
    await seedOwnLead("l_1", {
      contactFromSite: "https://orbit.example",
      contactPersonId: "found",
      contactRejected: ["https://linkedin.com/in/kim-comet"],
      contactSearchedAt: LONG_AGO,
      contactSearches: { clues: { at: LONG_AGO.toISOString(), personId: "found" } },
      editedCompany: "Orbit",
      editedEmail: "robin@orbit.example",
      editedLinkedinUrl: "https://linkedin.com/in/robin-orbit",
      editedLocation: "Lisbon, Portugal",
      editedName: "Robin Orbit",
      editedPosition: "Founder",
      editedXUrl: "https://x.com/robin_orbit",
      linksCheckedAt: LONG_AGO,
      personId: "author",
      siteEmail: "hi@orbit.example",
      siteUrl: "https://orbit.example",
    });
    const before = await stored();

    await expect(leads().moveToCampaign("l_1", PLACE)).resolves.toBe(true);

    await expect(stored()).resolves.toEqual({
      ...before,
      ...PLACE,
      updatedAt: expect.any(Date),
    });
  });

  it("drops the draft that the campaign which had the lead wrote", async () => {
    await seedOwnLead("l_1", {
      channel: "direct",
      channelReason: "Writes there",
      draftFailedAt: LONG_AGO,
      draftRequestedAt: LONG_AGO,
      messages: DRAFT,
      status: "hidden",
    });

    await leads().moveToCampaign("l_1", PLACE);

    const moved = await leads().findById("l_1");
    expect(moved?.messages).toEqual({});
    expect(moved).toMatchObject({
      channel: null,
      channelReason: null,
      draftFailedAt: null,
      draftRequestedAt: null,
    });
  });

  it("writes only over the status, campaign, score and post it was decided on", async () => {
    const seen = { campaignId: "p_1", id: "l_1", topScore: 80, topSignalId: "s_1" };
    await seedOwnLead("l_1", { campaignId: null, topScore: 80, topSignalId: "s_1" });
    const write = async (other: Partial<typeof seen>, statuses: readonly ("hidden" | "new")[]) =>
      leads().updateIfPlaceUnchanged(
        { ...seen, ...other, statuses },
        { ...PLACE, status: "ready" },
      );

    await expect(write({ campaignId: "c_2" }, ["new"])).resolves.toBe(false);
    await expect(write({ topScore: 81 }, ["new"])).resolves.toBe(false);
    await expect(write({ topSignalId: "s_2" }, ["new"])).resolves.toBe(false);
    await expect(write({}, ["hidden"])).resolves.toBe(false);
    await expect(write({}, ["hidden", "new"])).resolves.toBe(true);
    await expect(leads().findById("l_1")).resolves.toMatchObject({ ...PLACE, status: "ready" });
  });
});

describe("LeadRepository messages on D1", () => {
  it(
    "stores and reads back every set of messages as written",
    async () => {
      await seedOwnLead("l_1");

      await fc.assert(
        fc.asyncProperty(messages, async (written) => {
          await expect(leads().update("l_1", { messages: written })).resolves.toMatchObject({
            messages: written,
          });

          const read = await leads().findById("l_1");
          expect(read?.messages).toEqual(written);
        }),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("refuses messages it could not read back, before anything is stored", async () => {
    await seedOwnLead("l_1", { messages: DRAFT });
    const empty = { reply: { subject: null, text: "", templateVersion: 1 } };

    await expect(leads().update("l_1", { status: "ready", messages: empty })).rejects.toThrow(
      "lead.messages",
    );
    await expect(
      leads().updateIfStatus("l_1", ["new"], { status: "ready", messages: empty }),
    ).rejects.toThrow("lead.messages");

    await expect(leads().findById("l_1")).resolves.toMatchObject({
      status: "new",
      messages: DRAFT,
    });
  });

  it("saves each message only over an older one, and none for a lead that was contacted", async () => {
    const message = (text: string, templateVersion: number) => ({
      subject: null,
      text,
      templateVersion,
    });
    const messages = { reply: message("Reply 2", 2), direct: message("Direct 1", 1) };
    await seedOwnLead("l_1", { status: "ready", messages });
    await seedOwnLead("l_2", { status: "rejected", messages });
    await seedOwnLead("l_3", { status: "contacted", messages });

    for (const id of ["l_1", "l_2", "l_3"]) {
      await leads().saveMessages(writtenFor(id), {
        best: null,
        messages: { reply: message("Reply 1", 1), email: message('Email "1"\n\u0000', 1) },
      });
      await leads().saveMessages(writtenFor(id), {
        best: null,
        messages: { direct: message("Direct 2", 2) },
      });
    }

    for (const id of ["l_1", "l_2"]) {
      await expect(leads().findById(id)).resolves.toMatchObject({
        channel: null,
        messages: {
          reply: message("Reply 2", 2),
          direct: message("Direct 2", 2),
          email: message('Email "1"\n\u0000', 1),
        },
      });
    }

    await expect(leads().findById("l_3")).resolves.toMatchObject({ messages });
    await expect(
      leads().saveMessages(writtenFor("l_1"), { best: null, messages: { reply: message("", 3) } }),
    ).rejects.toThrow("lead.messages");
  });

  it("saves no message, and no channel, for a person who is no longer behind the lead", async () => {
    await seedPerson(d1.client, "robin", { profileUrl: "https://x.com/robin" });
    await seedPerson(d1.client, "kim", { profileUrl: "https://x.com/kim" });
    const people = { contactPersonId: "robin", editedName: "Robin", personId: "kim" };
    const found = { ...people, personId: null };
    const leadsWith: Array<[id: string, Partial<Prisma.LeadUncheckedCreateInput>]> = [
      ["l_same", people],
      ["l_taken_off", { ...people, contactPersonId: null }],
      ["l_other", { ...people, personId: "robin" }],
      ["l_renamed", { ...people, editedName: null }],
      ["l_found", people],
    ];

    for (const [id, data] of leadsWith) {
      await seedOwnLead(id, { ...data, personKey: id, status: "ready" });
      await leads().saveMessages(writtenFor(id, id === "l_found" ? found : people), {
        best: { channel: "direct", channelReason: "Writes there" },
        messages: DRAFT,
      });
    }

    const saved = await Promise.all(leadsWith.map(async ([id]) => leads().findById(id)));
    const isSaved = { channel: "direct", channelReason: "Writes there", messages: DRAFT };
    const isRefused = { channel: null, channelReason: null, messages: {} };
    expect(saved).toMatchObject([isSaved, isRefused, isRefused, isRefused, isSaved]);
  });

  it("saves no message that was written before another campaign took the lead", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_before", { campaignId: null, status: "ready" });
    await seedOwnLead("l_moved", { campaignId: "c_2", status: "ready" });

    for (const id of ["l_before", "l_moved"]) {
      await leads().saveMessages(writtenFor(id), { best: null, messages: DRAFT });
    }

    const saved = await leads().listByIds(["l_before", "l_moved"], "t_1");
    expect(Object.fromEntries(saved.map(({ id, messages }) => [id, messages]))).toEqual({
      l_before: DRAFT,
      l_moved: {},
    });
  });

  it("keeps the channel a lead has when more messages are written", async () => {
    await seedOwnLead("l_1", { channel: "reply", channelReason: "Asked", status: "ready" });

    await leads().saveMessages(writtenFor("l_1"), {
      best: { channel: "direct", channelReason: null },
      messages: DRAFT,
    });

    await expect(leads().findById("l_1")).resolves.toMatchObject({
      channel: "reply",
      channelReason: "Asked",
      messages: DRAFT,
    });
  });

  it("names the messages column when it holds something else", async () => {
    await seedOwnLead("l_1", { messages: { fax: { text: "Invented" } } });

    await expect(leads().findById("l_1")).rejects.toThrow("lead.messages");
  });
});

describe("LeadRepository updates on D1", () => {
  it("leaves a lead contacted in the meantime alone and says so", async () => {
    await seedOwnLead("l_1", { status: "contacted", statusChangedAt: LONG_AGO });
    await seedOwnLead("l_2", { status: "ready", statusChangedAt: LONG_AGO });
    const before = await leads().findById("l_1");

    await expect(
      leads().updateIfStatus("l_1", ["new", "ready"], { messages: DRAFT }),
    ).resolves.toBe(false);
    await expect(
      leads().updateIfStatus("l_2", ["new", "ready"], { messages: DRAFT }),
    ).resolves.toBe(true);

    await expect(leads().findById("l_1")).resolves.toEqual(before);
    await expect(leads().findById("l_2")).resolves.toMatchObject({
      messages: DRAFT,
      statusChangedAt: LONG_AGO,
    });
  });

  it("records what was sent only over the state it was decided on", async () => {
    await seedOwnLead("l_1", { status: "contacted" });
    const read = await leads().findById("l_1");
    assert(read);

    await expect(leads().updateIfOutcomeUnchanged(read, { sentChannel: "email" })).resolves.toBe(
      true,
    );
    const filled = await leads().findById("l_1");
    expect(filled).toMatchObject({ status: "contacted", sentChannel: "email", sentText: null });

    await expect(
      leads().updateIfOutcomeUnchanged(read, { sentChannel: "direct", sentText: "Late" }),
    ).resolves.toBe(false);
    await expect(leads().findById("l_1")).resolves.toEqual(filled);
  });

  it("lets only one of ten openings start a draft, and only over the state it was decided on", async () => {
    await seedOwnLead("l_1", { status: "ready" });
    const read = await leads().findById("l_1");
    assert(read);
    const start = async (index: number) =>
      leads().updateIfDraftUnchanged(read, {
        draftRequestedAt: new Date(LONG_AGO.getTime() + index),
      });

    const started = await Promise.all(Array.from({ length: 10 }, async (_, index) => start(index)));

    expect(started.filter(Boolean)).toHaveLength(1);
    const requested = await leads().findById("l_1");
    assert(requested);
    const failed = { draftFailedAt: new Date("2026-03-01T12:00:00.000Z") };
    await expect(leads().updateIfDraftUnchanged(requested, failed)).resolves.toBe(true);
    await expect(leads().updateIfDraftUnchanged(requested, failed)).resolves.toBe(false);
  });

  it("starts one contact search for a double click, and the next one when the last one ran out", async () => {
    const at = new Date("2026-03-01T12:00:00.000Z");
    const request = async (minutes: number) =>
      leads().requestContactSearch("l_1", {
        now: new Date(at.getTime() + minutes * 60_000),
        requestedBefore: new Date(at.getTime() + (minutes - 3) * 60_000),
      });
    await seedOwnLead("l_1", { contactFailedAt: LONG_AGO });

    const started = await Promise.all(Array.from({ length: 10 }, async () => request(0)));

    expect(started.filter(Boolean)).toHaveLength(1);
    await expect(leads().findById("l_1")).resolves.toMatchObject({
      contactFailedAt: null,
      contactRequestedAt: at,
    });
    await expect(request(3)).resolves.toBe(false);
    await expect(request(3.1)).resolves.toBe(true);
    await expect(
      leads().requestContactSearch("l_none", { now: at, requestedBefore: at }),
    ).resolves.toBe(false);
  });

  it("writes the result of a contact search only over the details it was asked with", async () => {
    const at = new Date("2026-03-01T12:00:00.000Z");
    await seedOwnLead("l_1", { contactRequestedAt: at, editedName: "Ada Invented" });
    const asked = { contactRequestedAt: at, contactSearchedAt: null, id: "l_1" };

    const marked = await Promise.all(
      Array.from({ length: 5 }, async () =>
        leads().updateIfContactUnchanged(asked, { contactSearchedAt: at }),
      ),
    );

    expect(marked.filter(Boolean)).toHaveLength(1);
    const found = {
      contactRejected: ["Bo Invented"],
      contactRequestedAt: null,
      contactSearches: { clues: { at: at.toISOString(), personId: "ada" } },
    };
    await expect(
      leads().updateIfContactUnchanged(
        { contactRequestedAt: at, editedName: "Ada Other", id: "l_1" },
        found,
      ),
    ).resolves.toBe(false);
    await expect(
      leads().updateIfContactUnchanged(
        { contactRequestedAt: at, editedName: "Ada Invented", id: "l_1" },
        found,
      ),
    ).resolves.toBe(true);
    await expect(leads().findById("l_1")).resolves.toMatchObject(found);
    await expect(
      leads().updateIfContactUnchanged({ id: "l_1", statuses: ["ready"] }, { editedName: null }),
    ).resolves.toBe(false);
    await expect(
      leads().updateIfContactUnchanged({ id: "l_1", statuses: ["new"] }, { editedName: null }),
    ).resolves.toBe(true);
  });

  it("dates a status change, and only a status change", async () => {
    await seedOwnLead("l_1", { statusChangedAt: LONG_AGO });
    const started = Date.now();

    const enriched = await leads().update("l_1", { channel: "email", channelReason: "Has one" });
    expect(enriched).toMatchObject({ channel: "email", statusChangedAt: LONG_AGO });

    const ready = await leads().update("l_1", { status: "ready" });
    expect(ready.status).toBe("ready");
    expect(ready.statusChangedAt.getTime()).toBeGreaterThanOrEqual(started);

    await d1.client.lead.update({ where: { id: "l_1" }, data: { statusChangedAt: LONG_AGO } });
    await leads().updateIfStatus("l_1", ["ready"], { status: "contacted" });
    const contacted = await leads().findById("l_1");
    expect(contacted?.status).toBe("contacted");
    expect(contacted?.statusChangedAt.getTime()).toBeGreaterThanOrEqual(started);
  });
});

describe("LeadRepository.moveStatus on D1", () => {
  it("moves the leads still in the first status, dates the change and names those alone", async () => {
    await seedOwnLead("l_1", { status: "hidden", statusChangedAt: LONG_AGO });
    await seedOwnLead("l_2", { status: "hidden", statusChangedAt: LONG_AGO });
    await seedOwnLead("l_ready", { status: "ready", statusChangedAt: LONG_AGO });
    await seedOwnLead("l_left", { status: "hidden", statusChangedAt: LONG_AGO });
    const started = Date.now();
    const move = async () =>
      leads().moveStatus(["l_1", "l_2", "l_ready", "l_none"], { from: "hidden", to: "new" });

    const moved = await Promise.all([move(), move()]);

    expect(moved.flat().toSorted()).toEqual(["l_1", "l_2"]);
    const rows = await d1.client.lead.findMany({ orderBy: { id: "asc" } });
    expect(rows.map(({ id, status }) => [id, status])).toEqual([
      ["l_1", "new"],
      ["l_2", "new"],
      ["l_left", "hidden"],
      ["l_ready", "ready"],
    ]);
    expect(rows.map(({ statusChangedAt }) => statusChangedAt.getTime() >= started)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("moves more leads than one statement can name, and nothing for no lead", async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `l_${String(index)}`);
    await d1.client.lead.createMany({
      data: ids.map((id) => ({
        ...OWNER,
        id,
        messages: {},
        personKey: id,
        status: "hidden" as const,
        topScore: 80,
      })),
    });

    await expect(leads().moveStatus([], { from: "hidden", to: "new" })).resolves.toEqual([]);
    const moved = await leads().moveStatus(ids, { from: "hidden", to: "new" });

    expect(moved.toSorted()).toEqual(ids.toSorted());
    await expect(d1.client.lead.count({ where: { status: "new" } })).resolves.toBe(ids.length);
  });
});

describe("LeadRepository and approached leads on D1", () => {
  const RIVAL_PLACE = { topScore: 80, topSignalId: "s_1" };
  const all: string[] = [];

  beforeEach(async () => {
    const lead = { ...RIVAL_PLACE, status: "ready", statusChangedAt: LONG_AGO } as const;
    const sendTo = "https://linkedin.example/in/tobin";
    all.length = 0;
    all.push("none");
    await seedOwnLead("none", lead);

    for (const state of LeadMessageStateSchema.options) {
      await seedOwnLead(state, lead);
      await d1.client.leadMessage.create({
        data: {
          channel: "direct",
          direction: "outgoing",
          kind: "request",
          leadId: state,
          occurredAt: LONG_AGO,
          organizationId: "t_1",
          pressId: `press_${state}`,
          sendTo,
          state,
          text: "Hi Tobin",
        },
      });
      all.push(state);
    }

    await d1.client.sendingAccount.create({
      data: {
        attemptedAt: LONG_AGO,
        id: "a_1",
        kind: "linkedin",
        organizationId: "t_1",
        state: "a",
      },
    });

    for (const relation of [...LeadRelationSchema.options, null]) {
      for (const acceptedAt of [null, LONG_AGO]) {
        const id = `${String(relation)}${acceptedAt === null ? "" : "_accepted"}`;
        await seedOwnLead(id, lead);
        await d1.client.leadConnection.create({
          data: {
            acceptedAt,
            address: sendTo,
            leadId: id,
            organizationId: "t_1",
            readAt: LONG_AGO,
            relation,
            sendingAccountId: "a_1",
          },
        });
        all.push(id);
      }
    }

    await seedOwnLead("without_connection", { ...lead, approachedAt: LONG_AGO });
    all.push("without_connection");
  });

  const UNAPPROACHED = ["asked", "failed", "none", "not_found", "null", "stranger", "unreachable"];

  async function hiddenIds(): Promise<string[]> {
    return idsOf(
      await d1.client.lead.findMany({ orderBy: { id: "asc" }, where: { status: "hidden" } }),
    );
  }

  it("hides only the leads nobody wrote to, asked to connect or is connected with, in one statement", async () => {
    await seedOwnLead("new", { status: "new" });
    d1.resetStatements();

    await leads().hideUnlessApproached([...all, "new"], "ready");

    expect(d1.statements).toEqual([expect.stringMatching(/^UPDATE /)]);
    await expect(hiddenIds()).resolves.toEqual(UNAPPROACHED);
    const hidden = await d1.client.lead.findUniqueOrThrow({ where: { id: "none" } });
    expect(hidden.statusChangedAt.getTime()).toBeGreaterThan(LONG_AGO.getTime());
  });

  it("takes back only a ready lead that nobody approached, in one statement", async () => {
    await seedOwnLead("hidden", { status: "hidden" });
    d1.resetStatements();

    const taken = await Promise.all(
      [...all, "hidden"].map(async (id) => leads().takeBackUnlessApproached(id)),
    );

    expect(d1.statements).toHaveLength(taken.length);
    expect(taken.filter(Boolean)).toHaveLength(UNAPPROACHED.length);
    const waiting = await d1.client.lead.findMany({
      orderBy: { id: "asc" },
      where: { status: "new" },
    });
    expect(idsOf(waiting)).toEqual(UNAPPROACHED);
  });

  it("tells which leads somebody approached", async () => {
    const unapproached: string[] = [];

    for (const id of all) {
      if (!(await leads().isApproached(id))) {
        unapproached.push(id);
      }
    }

    expect(unapproached.toSorted()).toEqual(UNAPPROACHED);
    await expect(leads().isApproached("deleted")).resolves.toBe(false);
  });

  it("writes a place that hides only over a lead nobody approached, in one statement", async () => {
    const seen = { ...RIVAL_PLACE, campaignId: "p_1", statuses: ["ready"] as const };
    d1.resetStatements();

    for (const id of all) {
      await leads().updateIfPlaceUnchanged({ ...seen, id }, { status: "hidden" });
    }

    expect(d1.statements).toHaveLength(all.length);
    await expect(hiddenIds()).resolves.toEqual(UNAPPROACHED);
    await expect(
      leads().updateIfPlaceUnchanged({ ...seen, id: "requested" }, { topScore: 90 }),
    ).resolves.toBe(true);
  });

  it("hides more leads than one statement can name, and nothing for no lead", async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `l_${String(index)}`);
    await d1.client.lead.createMany({
      data: ids.map((id) => ({
        ...OWNER,
        id,
        messages: {},
        personKey: id,
        status: "new" as const,
        topScore: 80,
      })),
    });

    await leads().hideUnlessApproached([], "new");
    await expect(hiddenIds()).resolves.toEqual([]);
    await leads().hideUnlessApproached(ids, "new");

    await expect(hiddenIds()).resolves.toEqual(ids.toSorted());
  });
});

describe("LeadRepository.linkNamedCompany on D1", () => {
  it("keeps the company a headline names to that lead, and forgets a deleted one", async () => {
    await d1.client.company.create({ data: { id: "c_1" } });
    await seedPerson(d1.client, "tobin");
    await seedOwnLead("l_1", { personId: "tobin" });
    await seedOwnLead("l_2", { personId: "tobin", personKey: "other" });
    const named = async () =>
      d1.client.lead.findMany({ orderBy: { id: "asc" }, select: { namedCompanyId: true } });

    await leads().linkNamedCompany("l_1", "c_1");
    await leads().linkNamedCompany("deleted", "c_1");

    await expect(named()).resolves.toEqual([{ namedCompanyId: "c_1" }, { namedCompanyId: null }]);
    await expect(
      d1.client.person.findUniqueOrThrow({ where: { id: "tobin" } }),
    ).resolves.toMatchObject({ companyId: null });

    await d1.client.company.delete({ where: { id: "c_1" } });
    await expect(named()).resolves.toEqual([{ namedCompanyId: null }, { namedCompanyId: null }]);
  });
});

describe("LeadRepository.takeStuck on D1", () => {
  const now = new Date("2026-03-01T12:00:00.000Z");
  const hoursAgo = (hours: number): Date => new Date(now.getTime() - hours * 3_600_000);
  const take = async (limit = 10): Promise<string[]> =>
    idsOf(await leads().takeStuck({ limit, now, untouchedSince: hoursAgo(1) }));

  beforeEach(async () => {
    await seedSubscription(d1.client, "t_1", { status: "active" });
  });

  it("takes paid leads that nobody finished looking up, best first, and leaves the rest alone", async () => {
    const untouched = { statusChangedAt: hoursAgo(2), updatedAt: hoursAgo(1) };
    await seedOwnLead("l_low", { ...untouched, topScore: 60 });
    await seedOwnLead("l_best", { ...untouched, topScore: 90 });
    await seedOwnLead("l_middle", { ...untouched, topScore: 70 });
    await seedOwnLead("l_ready", { ...untouched, status: "ready" });
    await seedOwnLead("l_hidden", { ...untouched, status: "hidden" });
    await seedOwnLead("l_fresh", { ...untouched, updatedAt: hoursAgo(0.9) });
    await seedLead(d1.client, "l_unpaid", { organizationId: "t_2", productId: "p_2" }, untouched);
    const ready = await leads().findById("l_ready");

    expect((await take(2)).toSorted()).toEqual(["l_best", "l_middle"]);
    await expect(take()).resolves.toEqual(["l_low"]);
    await expect(take()).resolves.toEqual([]);

    await expect(leads().findById("l_best")).resolves.toMatchObject({
      status: "new",
      statusChangedAt: hoursAgo(2),
      updatedAt: now,
    });
    await expect(leads().findById("l_ready")).resolves.toEqual(ready);
  });

  it("waits as long again as the lead had waited at its last try, however old the lead is", async () => {
    const old = { createdAt: LONG_AGO, updatedAt: hoursAgo(8) };
    await seedOwnLead("l_due", { ...old, statusChangedAt: hoursAgo(16) });
    await seedOwnLead("l_early", { ...old, statusChangedAt: hoursAgo(17) });

    await expect(take()).resolves.toEqual(["l_due"]);
  });
});

describe("LeadRepository.listIdsWithoutFacts on D1", () => {
  const now = new Date("2026-03-01T12:00:00.000Z");
  const hoursAgo = (hours: number): Date => new Date(now.getTime() - hours * 3_600_000);
  const list = async (limit = 20): Promise<string[]> =>
    leads().listIdsWithoutFacts({ createdBefore: hoursAgo(1), limit, triedBefore: hoursAgo(6) });
  const profile = (id: string): string => `https://linkedin.com/in/${id}`;

  async function seedKnown(
    id: string,
    person: Partial<Prisma.PersonUncheckedCreateInput>,
    lead: Partial<Prisma.LeadUncheckedCreateInput> = {},
  ): Promise<void> {
    await seedPerson(d1.client, id, { profileUrl: profile(id), updatedAt: hoursAgo(7), ...person });
    await seedOwnLead(id, {
      createdAt: hoursAgo(2),
      personId: id,
      personKey: profile(id),
      ...lead,
    });
  }

  beforeEach(async () => {
    await seedSubscription(d1.client, "t_1", { status: "active" });
  });

  it("lists paid leads with a personal profile nobody looked up yet, in any open status", async () => {
    const old = { createdAt: hoursAgo(2) };
    await seedOwnLead("linkedin", { ...old, personKey: profile("a") });
    await seedOwnLead("x", { ...old, personKey: "https://x.com/a", status: "contacted" });
    await seedOwnLead("reddit", { ...old, personKey: "https://reddit.com/user/a", status: "won" });
    await seedOwnLead("company", { ...old, personKey: "https://linkedin.com/company/a" });
    await seedOwnLead("handle", { ...old, personKey: "linkedin:a" });
    await seedOwnLead("rejected", { ...old, personKey: profile("b"), status: "rejected" });
    await seedOwnLead("hidden", { ...old, personKey: profile("c"), status: "hidden" });
    await seedOwnLead("fresh", { createdAt: hoursAgo(0.5), personKey: profile("d") });
    await seedLead(
      d1.client,
      "unpaid",
      { organizationId: "t_2", productId: "p_2" },
      { ...old, personKey: profile("a") },
    );

    expect((await list()).toSorted()).toEqual(["linkedin", "reddit", "x"]);
    await expect(list(2)).resolves.toHaveLength(2);
  });

  it("lists a known person again only while no lookup answered, and not right after a try", async () => {
    const enriched = { enrichedAt: hoursAgo(48) };
    await seedKnown("never", {});
    await seedKnown("tried", { updatedAt: hoursAgo(5) });
    await seedKnown("done", enriched);
    await seedKnown("unlinked", enriched, { personId: null });

    expect((await list()).toSorted()).toEqual(["never", "unlinked"]);
  });

  it("never lists a company's lead, also once a person was found there", async () => {
    await seedKnown("website", {}, { personKey: "company:orbit.example" });
    await seedKnown("page", {}, { personKey: "https://linkedin.com/company/orbit" });
    await seedKnown("person", {});

    await expect(list()).resolves.toEqual(["person"]);
  });

  it("finds the person of each lead by index", async () => {
    const plans = await readPlans(d1, list);

    expect(plans).toHaveLength(1);
    expect(plans.flat().filter((step) => /^SCAN p\b/.test(step))).toEqual([]);
  });
});

describe("LeadRepository.listForRecheck on D1", () => {
  const PAGE = "https://linkedin.com/company/orbit";
  const BO = "https://forum.example/user/bo";
  const ORBIT = { companyId: "orbit", domains: ["orbit.example"], linkedinUrls: [PAGE] };
  const stranger = { organizationId: "t_2", productId: "p_2" };

  async function exclude(exclusions: string[], id = "p_1"): Promise<void> {
    await d1.client.campaign.update({ where: { id }, data: { exclusions } });
  }

  async function listed(scope: RecheckScope): Promise<Record<string, string[]>> {
    const found = await leads().listForRecheck(scope);
    return Object.fromEntries(
      found.map(({ exclusions, id }) => [id, exclusions.toSorted()]).toSorted(),
    );
  }

  beforeEach(async () => {
    await exclude(["Orbit", "Tern"]);
    await exclude(["Rival"], "p_2");
    await seedPerson(d1.client, "ada", { profileUrl: ADA });
    await seedPerson(d1.client, "bo", { profileUrl: BO });
  });

  it("lists who waits for a person, is linked to them, or has them as the proven account", async () => {
    await seedOwnLead("linked", { personId: "ada", status: "ready" });
    await seedOwnLead("placed", { personId: "ada", status: "new" });
    await seedLead(d1.client, "unlinked", stranger, { personKey: ADA, status: "ready" });
    await seedOwnLead("proven", {
      contactFromSite: "ada.example",
      contactPersonId: "ada",
      status: "ready",
    });
    await seedOwnLead("searched", { contactPersonId: "ada", status: "ready" });
    await seedOwnLead("another", { personId: "bo", personKey: ADA, status: "ready" });
    await seedOwnLead("typed", { editedLinkedinUrl: ADA, editedXUrl: ADA, status: "ready" });
    await seedOwnLead("hidden", { personId: "ada", status: "hidden" });
    await seedOwnLead("contacted", { personId: "ada", status: "contacted" });

    await expect(listed({ profileUrl: ADA })).resolves.toEqual({
      linked: ["Orbit", "Tern"],
      placed: ["Orbit", "Tern"],
      proven: ["Orbit", "Tern"],
      unlinked: ["Rival"],
    });
  });

  it("lists whose employer a company is proven to be, and nobody by a guess", async () => {
    await d1.client.company.createMany({
      data: [
        { domain: "orbit-old.example", id: "orbit" },
        { domain: "orbit.example", id: "same_site" },
        { id: "same_page", linkedinUrl: PAGE },
        { domain: "tern.example", id: "tern" },
      ],
    });
    const at = async (id: string, companyId: string, foundCompanyId: string | null = companyId) => {
      await seedPerson(d1.client, id, { companyId, foundCompanyId });
      await seedOwnLead(id, { personId: id, status: "ready" });
    };
    const after = async (id: string, post: Partial<Prisma.SignalUncheckedCreateInput>) => {
      await seedSignal(d1.client, `s_${id}`, post);
      await seedOwnLead(id, { status: "ready", topSignalId: `s_${id}` });
    };
    await at("at_orbit", "orbit");
    await at("at_same_site", "same_site");
    await at("at_same_page", "same_page");
    await at("at_tern", "tern");
    await at("guessed", "orbit", null);
    await seedOwnLead("is_page", { personKey: PAGE, status: "new" });
    await after("joined", { companyDomain: "https://www.Orbit.example/", kind: "job_change" });
    await after("hiring", {
      kind: "hiring",
      parentUrl: "https://www.linkedin.com/company/Orbit/?trk=jobs",
    });
    await after("asked", { companyDomain: "orbit.example", kind: "asking", parentUrl: PAGE });
    await seedOwnLead("contacted", { personKey: `${PAGE}/`, status: "contacted" });

    const found = await listed(ORBIT);

    expect(Object.keys(found)).toEqual([
      "at_orbit",
      "at_same_page",
      "at_same_site",
      "hiring",
      "is_page",
      "joined",
    ]);
  });

  it("lists whose top post it is, whoever wrote that", async () => {
    await seedSignal(d1.client, "s_named");
    await seedOwnLead("of_post", { status: "ready", topSignalId: "s_named" });
    await seedOwnLead("of_another", { status: "ready", topSignalId: "s_1" });
    await seedOwnLead("contacted", { status: "contacted", topSignalId: "s_named" });

    await expect(listed({ signalId: "s_named" })).resolves.toEqual({ of_post: ["Orbit", "Tern"] });
  });

  it("lists one lead whatever its status, with what each of its campaigns excludes", async () => {
    await seedSecondCampaign();
    await exclude(["Tern", "Nova"], "c_2");
    await seedOwnLead("both", { campaignId: null, status: "rejected" });
    await d1.client.signalGrade.create({
      data: { ...OWNER, campaignId: "c_2", leadId: "both", signalId: "s_1" },
    });

    await expect(listed({ leadId: "both" })).resolves.toEqual({ both: ["Nova", "Orbit", "Tern"] });
  });

  it("lists who is found by campaigns that exclude nothing too", async () => {
    await exclude([]);
    await seedOwnLead("linked", { personId: "ada", status: "ready" });

    await expect(listed({ profileUrl: ADA })).resolves.toEqual({ linked: [] });
  });

  it.each<{ scanned: string[]; scope: RecheckScope; what: string }>([
    { scanned: [], scope: { leadId: "l_1" }, what: "one lead" },
    { scanned: [], scope: { profileUrl: ADA }, what: "the leads of a person" },
    { scanned: [], scope: { signalId: "s_1" }, what: "the leads of a post" },
    { scanned: ["SCAN l"], scope: ORBIT, what: "the leads, for a company that a post can name" },
  ])("reads only $what", async ({ scanned, scope }) => {
    const plans = await readPlans(d1, async () => leads().listForRecheck(scope));

    expect(plans).toHaveLength(1);
    const scans = plans.flat().filter((step) => /^SCAN (?!CONSTANT|e\b|json_each\b)/.test(step));
    expect(scans).toEqual(scanned);
  });
});

describe("LeadRepository and the links of Reddit leads on D1", () => {
  const now = new Date("2026-03-01T12:00:00.000Z");
  const minutesAgo = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
  const reddit = (name: string): string => `https://reddit.com/user/${name}`;
  const list = async (limit = 20): Promise<string[]> =>
    leads().listIdsWithUncheckedLinks({ createdBefore: minutesAgo(60), limit });

  async function seedReddit(
    id: string,
    data: Partial<Prisma.LeadUncheckedCreateInput> = {},
  ): Promise<void> {
    await seedOwnLead(id, {
      createdAt: minutesAgo(120),
      personKey: reddit(id),
      status: "ready",
      ...data,
    });
  }

  beforeEach(async () => {
    await seedSubscription(d1.client, "t_1", { status: "active" });
  });

  it("lists open Reddit leads of paying organizations, the newest first", async () => {
    const other = { organizationId: "t_2", productId: "p_2" };
    await seedReddit("ready", { createdAt: minutesAgo(90) });
    await seedReddit("contacted", { createdAt: minutesAgo(80), status: "contacted" });
    await seedReddit("won", { createdAt: minutesAgo(40_000), status: "won" });
    await seedReddit("new", { status: "new" });
    await seedReddit("rejected", { status: "rejected" });
    await seedReddit("hidden", { status: "hidden" });
    await seedReddit("x", { personKey: "https://x.com/robin" });
    await seedLead(d1.client, "unpaid", other, {
      createdAt: minutesAgo(120),
      personKey: reddit("robin"),
      status: "ready",
    });

    await expect(list()).resolves.toEqual(["contacted", "ready", "won"]);
    await expect(list(1)).resolves.toEqual(["contacted"]);
  });

  it("waits for the profile of a new lead, but not longer than an hour", async () => {
    await seedPerson(d1.client, "read", { enrichedAt: now, profileUrl: reddit("read") });
    await seedPerson(d1.client, "waiting", { profileUrl: reddit("waiting") });
    const fresh = { createdAt: minutesAgo(10) };
    await seedReddit("read", { ...fresh, personId: "read" });
    await seedReddit("waiting", { ...fresh, personId: "waiting" });
    await seedReddit("unknown", fresh);
    await seedReddit("late", { createdAt: minutesAgo(61), personId: "waiting" });

    await expect(list()).resolves.toEqual(["read", "late"]);
  });

  it("leaves out and never takes a lead with typed details, a found person or an earlier check", async () => {
    await seedPerson(d1.client, "found");
    const settled: Array<Partial<Prisma.LeadUncheckedCreateInput>> = [
      { contactPersonId: "found" },
      { editedCompany: "Acme" },
      { editedEmail: "robin@acme.example" },
      { editedLinkedinUrl: "https://linkedin.com/in/robin" },
      { editedLocation: "Lisbon, Portugal" },
      { editedName: "Robin" },
      { editedPosition: "CEO" },
      { editedXUrl: "https://x.com/robin" },
      { linksCheckedAt: minutesAgo(5) },
      { status: "rejected" },
    ];

    for (const [index, data] of settled.entries()) {
      await seedReddit(`settled_${index}`, data);
      await expect(leads().takeLinksCheck(`settled_${index}`, now)).resolves.toBe(false);
    }

    await expect(list()).resolves.toEqual([]);
  });

  it("takes each lead for one check only", async () => {
    await seedReddit("open");

    const taken = await Promise.all([
      leads().takeLinksCheck("open", now),
      leads().takeLinksCheck("open", now),
    ]);

    expect(taken.toSorted()).toEqual([false, true]);
    await expect(leads().findById("open")).resolves.toMatchObject({ linksCheckedAt: now });
    await expect(list()).resolves.toEqual([]);
    await expect(leads().takeLinksCheck("unknown", now)).resolves.toBe(false);
  });

  it("reads only the Reddit leads, not every lead", async () => {
    const plans = await readPlans(d1, list);

    expect(plans).toHaveLength(1);
    expect(plans.flat().filter((step) => /^SCAN/.test(step))).toEqual([]);
  });
});

describe("LeadRepository reads on D1", () => {
  it("lists a campaign's ready leads with their messages, best first", async () => {
    await seedPerson(d1.client, "ada", { name: "Ada Invented" });
    await seedOwnLead("l_low", { status: "ready", topScore: 60 });
    await seedOwnLead("l_best", {
      messages: DRAFT,
      personId: "ada",
      status: "ready",
      topScore: 90,
      topSignalId: "s_1",
    });
    await seedOwnLead("l_last", { status: "ready", topScore: 50 });
    await seedOwnLead("l_sent", { status: "contacted", topScore: 99 });
    const other = { organizationId: "t_2", productId: "p_2" };
    await seedLead(d1.client, "l_other", other, { status: "ready", topScore: 99 });
    await seedSecondCampaign();
    await seedOwnLead("l_second", { campaignId: "c_2", status: "ready", topScore: 99 });

    const unsent = await leads().listUnsent({ campaignId: "p_1", limit: 2 });

    expect(idsOf(unsent)).toEqual(["l_best", "l_low"]);
    expect(unsent[0]).toMatchObject({
      messages: DRAFT,
      person: { name: "Ada Invented" },
      topSignal: { source: expect.any(String) },
    });
    expect(idsOf(await leads().listUnsent({ campaignId: "c_2", limit: 2 }))).toEqual(["l_second"]);
  });

  it("pages through a campaign's leads of one status in the order of their ids", async () => {
    await seedPerson(d1.client, "ada", { name: "Ada Invented" });
    await seedOwnLead("l_b", { status: "hidden", personId: "ada", topSignalId: "s_1" });
    await seedOwnLead("l_a", { status: "hidden" });
    await seedOwnLead("l_c", { status: "hidden" });
    await seedOwnLead("l_new");
    await seedLead(
      d1.client,
      "l_organization",
      { organizationId: "t_2", productId: "p_2" },
      { status: "hidden" },
    );
    const hidden = { ...OWNER, limit: 2, status: "hidden" } as const;

    const first = await leads().listNextByStatus({ ...hidden, afterId: "" });

    expect(idsOf(first)).toEqual(["l_a", "l_b"]);
    expect(first[1]).toMatchObject({ person: { name: "Ada Invented" }, topSignal: { id: "s_1" } });
    expect(idsOf(await leads().listNextByStatus({ ...hidden, afterId: "l_b" }))).toEqual(["l_c"]);
    await expect(leads().listNextByStatus({ ...hidden, afterId: "l_c" })).resolves.toEqual([]);
  });

  it("pages through the leads another campaign has when the campaign graded them too", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_first", { status: "hidden" });
    await seedOwnLead("l_graded", { status: "hidden" });
    await seedOwnLead("l_second", { campaignId: "c_2", status: "hidden" });
    await seedOwnLead("l_without", { campaignId: "c_2", status: "hidden" });
    const grade = { leadId: "l_graded", organizationId: "t_1", productId: "p_1" };
    await d1.client.signalGrade.createMany({
      data: [
        { ...grade, campaignId: "p_1", signalId: "s_1" },
        { ...grade, campaignId: "c_2", signalId: "s_1" },
        { ...grade, campaignId: "c_2", signalId: "s_2" },
        { ...grade, leadId: "l_second", signalId: "s_2" },
      ],
    });
    const hiddenOf = async (campaignId: string) =>
      idsOf(
        await leads().listNextByStatus({
          ...OWNER,
          afterId: "",
          campaignId,
          limit: 10,
          status: "hidden",
        }),
      );

    await expect(hiddenOf("p_1")).resolves.toEqual(["l_first", "l_graded", "l_second"]);
    await expect(hiddenOf("c_2")).resolves.toEqual(["l_graded", "l_second", "l_without"]);

    const plans = await readPlans(d1, async () => {
      await hiddenOf("c_2");
    });
    expect(plans.flat().filter((step) => /^SCAN \S*(?:lead|signal_grade)/.test(step))).toEqual([]);
  });

  it("finds a lead with its person and best signal, for a founder only inside their organization", async () => {
    await seedPerson(d1.client, "ada", { name: "Ada Invented" });
    await seedOwnLead("l_1", { personId: "ada", topSignalId: "s_1" });
    await seedOwnLead("l_bare");
    const context = {
      id: "l_1",
      person: { id: "ada", name: "Ada Invented" },
      topSignal: { id: "s_1", text: "Invented post s_1" },
    };

    await expect(leads().findByIdAndOrganizationId("l_1", "t_1")).resolves.toMatchObject(context);
    await expect(leads().findByIdAndOrganizationId("l_1", "t_2")).resolves.toBeNull();
    await expect(leads().listByIds(["l_1", "l_gone"], "t_1")).resolves.toMatchObject([context]);
    await expect(leads().listByIds(["l_1"], "t_2")).resolves.toEqual([]);
    await expect(leads().findById("l_1")).resolves.toMatchObject(context);
    await expect(leads().findById("l_bare")).resolves.toMatchObject({
      person: null,
      topSignal: null,
    });
    await expect(leads().findById("l_none")).resolves.toBeNull();
  });

  it("lists an organization's leads by score, then newest first", async () => {
    await seedOwnLead("l_old", { topScore: 80, createdAt: new Date("2026-02-01T00:00:00Z") });
    await seedOwnLead("l_new", { topScore: 80, createdAt: new Date("2026-02-02T00:00:00Z") });
    await seedOwnLead("l_low", { topScore: 70, status: "ready", topSignalId: "s_1" });
    await seedOwnLead("l_won", { topScore: 99, status: "won" });
    await seedLead(
      d1.client,
      "l_organization",
      { organizationId: "t_2", productId: "p_2" },
      { topScore: 95 },
    );
    const open = { limit: 10, statuses: ["new", "ready"], organizationId: "t_1" } as const;

    const all = await leads().list(open);
    const best = await leads().list({ ...open, limit: 2 });

    expect(idsOf(all)).toEqual(["l_new", "l_old", "l_low"]);
    expect(all.at(-1)?.topSignal).toMatchObject({ id: "s_1" });
    expect(idsOf(best)).toEqual(["l_new", "l_old"]);
  });

  it("counts a paying organization's leads of a window and lists the best of them", async () => {
    const createdSince = new Date("2026-06-01T07:00:00.000Z");
    const createdBefore = new Date("2026-06-02T07:00:00.000Z");
    const justBefore = (date: Date): Date => new Date(date.getTime() - 1);
    const window = { createdBefore, createdSince, statuses: ["new", "ready"] } as const;
    const top = { ...window, limit: 2, organizationId: "t_1" };
    await seedOwnLead("l_first", { createdAt: createdSince });
    await seedOwnLead("l_last", { createdAt: justBefore(createdBefore), topSignalId: "s_1" });
    await seedOwnLead("l_best", { createdAt: createdSince, status: "ready", topScore: 90 });
    await seedOwnLead("l_early", { createdAt: justBefore(createdSince), topScore: 99 });
    await seedOwnLead("l_late", { createdAt: createdBefore, topScore: 99 });
    await seedOwnLead("l_won", { createdAt: createdSince, status: "won", topScore: 99 });
    await seedLead(
      d1.client,
      "l_organization",
      { organizationId: "t_2", productId: "p_2" },
      { createdAt: createdSince },
    );

    await expect(leads().listTopOfPayingOrganization(top)).resolves.toEqual({
      count: 0,
      leads: [],
    });

    await seedSubscription(d1.client, "t_1");
    const { count, leads: best } = await leads().listTopOfPayingOrganization(top);

    expect(count).toBe(3);
    expect(idsOf(best)).toEqual(["l_best", "l_last"]);
    expect(best[1]?.topSignal).toMatchObject({ id: "s_1" });
  });

  it("pages through the leads whose status changed since a date, equal ones in a fixed order", async () => {
    const since = new Date("2026-02-02T00:00:00Z");
    const createdAt = new Date("2026-02-01T00:00:00Z");
    await seedOwnLead("l_b", { createdAt, statusChangedAt: since });
    await seedOwnLead("l_a", { createdAt, statusChangedAt: since });
    await seedOwnLead("l_c", { createdAt, statusChangedAt: since });
    await seedOwnLead("l_before", { topScore: 99, statusChangedAt: new Date(since.getTime() - 1) });
    const page = {
      changedAfter: since,
      limit: 2,
      statuses: ["new"],
      organizationId: "t_1",
    } as const;

    expect(idsOf(await leads().list(page))).toEqual(["l_a", "l_b"]);
    expect(idsOf(await leads().list({ ...page, skip: 2 }))).toEqual(["l_c"]);
    await expect(leads().list({ ...page, skip: 3 })).resolves.toEqual([]);
  });

  it("lists a campaign's latest outcomes, most recently decided first", async () => {
    await seedOwnLead("l_first", {
      status: "rejected",
      rejectionReason: "Too small",
      statusChangedAt: new Date("2026-02-01T00:00:00Z"),
    });
    await seedOwnLead("l_last", {
      status: "rejected",
      statusChangedAt: new Date("2026-02-03T00:00:00Z"),
    });
    await seedOwnLead("l_second", {
      status: "rejected",
      rejectionReason: "An agency",
      statusChangedAt: new Date("2026-02-02T00:00:00Z"),
    });
    await seedOwnLead("l_open");
    await seedLead(
      d1.client,
      "l_organization",
      { organizationId: "t_2", productId: "p_2" },
      { status: "rejected" },
    );

    const recent = await leads().listRecentByStatus({
      campaignId: "p_1",
      limit: 2,
      statuses: ["rejected"],
    });
    const ids = await leads().listIdsByStatus("p_1", ["new", "rejected"]);

    expect(recent).toMatchObject([
      { id: "l_last", rejectionReason: null },
      { id: "l_second", rejectionReason: "An agency" },
    ]);
    expect(ids.toSorted()).toEqual(["l_first", "l_last", "l_open", "l_second"]);
  });

  it("counts an organization's leads for every status, 0 included", async () => {
    await seedOrganization(d1.client, "t_none");
    await seedOwnLead("l_1");
    await seedOwnLead("l_2");
    await seedOwnLead("l_3", { status: "won" });
    await seedLead(
      d1.client,
      "l_organization",
      { organizationId: "t_2", productId: "p_2" },
      { status: "ready" },
    );
    const none = {
      new: 0,
      ready: 0,
      contacted: 0,
      replied: 0,
      meeting: 0,
      won: 0,
      rejected: 0,
      hidden: 0,
    };

    await expect(leads().countByStatus("t_1")).resolves.toEqual({ ...none, new: 2, won: 1 });
    await expect(leads().countByStatus("t_none")).resolves.toEqual(none);
  });

  it("names each organization that has one of the leads once, and none for an unknown lead", async () => {
    await seedOwnLead("l_1");
    await seedOwnLead("l_2");
    await seedLead(d1.client, "l_other", { organizationId: "t_2", productId: "p_2" });

    const both = await leads().listOrganizationIds(["l_1", "l_2", "l_other", "l_none"]);

    expect(both.toSorted()).toEqual(["t_1", "t_2"]);
    await expect(leads().listOrganizationIds(["l_none"])).resolves.toEqual([]);
  });

  it("lists the leads a product found first, decided or not, without the hidden ones", async () => {
    const found = (hour: number) => ({ createdAt: new Date(LONG_AGO.getTime() + hour) });
    await seedOwnLead("l_4", { ...found(4), topScore: 99 });
    await seedOwnLead("l_3b", found(3));
    await seedOwnLead("l_3a", { ...found(3), status: "rejected" });
    await seedOwnLead("l_2", { ...found(2), status: "hidden" });
    await seedOwnLead("l_1", { ...found(1), topSignalId: "s_1" });
    await seedLead(d1.client, "l_other", { organizationId: "t_2", productId: "p_2" }, found(0));

    const first = await leads().listFirstFound({ limit: 3, productId: "p_1" });

    expect(idsOf(first)).toEqual(["l_1", "l_3a", "l_3b"]);
    expect(first[0]?.topSignal).toMatchObject({ id: "s_1" });
  });

  it("lists when each lead of a product was found and hidden, the first found first", async () => {
    const at = (hour: number) => new Date(LONG_AGO.getTime() + hour);
    const second = { createdAt: at(2), statusChangedAt: at(3) };
    const first = { createdAt: at(1), statusChangedAt: at(4) };
    await seedOwnLead("l_second", { ...second, status: "hidden" });
    await seedOwnLead("l_first", { ...first, status: "hidden" });
    await seedOwnLead("l_new", { createdAt: at(1) });

    await expect(leads().listHidden("p_1")).resolves.toEqual([
      { ...first, id: "l_first" },
      { ...second, id: "l_second" },
    ]);
    await expect(leads().listHidden("p_2")).resolves.toEqual([]);
  });

  it("lists a product's leads of one person, by any of many profiles or by name", async () => {
    await seedPerson(d1.client, "ada", { profileUrl: ADA });
    await seedPerson(d1.client, "cy", { name: "Cy Example" });
    await seedSignal(d1.client, "s_named", { authorName: "Cy Example" });
    await seedOwnLead("l_person", { personId: "ada" });
    await seedOwnLead("l_key", { personKey: "https://forum.example/user/bo" });
    await seedOwnLead("l_named", { personId: "cy" });
    await seedOwnLead("l_author", { topSignalId: "s_named" });
    await seedOwnLead("l_unnamed", { topSignalId: "s_1" });
    await seedLead(
      d1.client,
      "l_other",
      { organizationId: "t_2", productId: "p_2" },
      { personId: "ada" },
    );
    const strangers = Array.from({ length: D1_MAX_BOUND_PARAMETERS }, (_, index) => `x-${index}`);

    const ofPerson = (name: string | null) =>
      leads().listByIdentity({
        name,
        productId: "p_1",
        profileUrls: [ADA, ...strangers, "https://forum.example/user/bo"],
      });

    expect(idsOf(await ofPerson(null)).toSorted()).toEqual(["l_key", "l_person"]);
    expect(new Set(idsOf(await ofPerson("Cy Example")))).toEqual(
      new Set(["l_author", "l_key", "l_named", "l_person"]),
    );
  });

  it("counts a product's leads without the rejected, the hidden and those found by engagement", async () => {
    await seedSignal(d1.client, "s_engaging", { kind: "engaging" });
    await seedSignal(d1.client, "s_engaging_own", { kind: "engaging_own" });
    await seedOwnLead("l_asking", { topSignalId: "s_1" });
    await seedOwnLead("l_without_signal", { status: "won" });
    await seedOwnLead("l_engaging", { topSignalId: "s_engaging" });
    await seedOwnLead("l_engaging_own", { topSignalId: "s_engaging_own" });
    await seedOwnLead("l_rejected", { status: "rejected", topSignalId: "s_1" });
    await seedOwnLead("l_hidden", { status: "hidden", topSignalId: "s_1" });
    await seedLead(d1.client, "l_other", { organizationId: "t_2", productId: "p_2" });

    await expect(leads().countWithoutEngagement("p_1")).resolves.toBe(2);
  });

  it("counts the leads of each campaign without the rejected and the hidden", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_first");
    await seedOwnLead("l_none", { campaignId: null, status: "won" });
    await seedOwnLead("l_second", { campaignId: "c_2", status: "contacted" });
    await seedOwnLead("l_rejected", { campaignId: "c_2", status: "rejected" });
    await seedOwnLead("l_hidden", { campaignId: "c_2", status: "hidden" });
    await seedLead(d1.client, "l_other", { organizationId: "t_2", productId: "p_2" });

    const count = async (organizationId: string, statuses = foundLeadStatuses) =>
      leads().countByCampaign({ organizationId, statuses });

    await expect(count("t_1")).resolves.toEqual(
      new Map([
        ["p_1", 2],
        ["c_2", 1],
      ]),
    );
    await expect(count("t_1", ["contacted"])).resolves.toEqual(new Map([["c_2", 1]]));
    await expect(count("t_none")).resolves.toEqual(new Map());
  });

  it("reads the leads of one campaign, and those that name none for the first", async () => {
    await seedSecondCampaign();
    await seedOwnLead("l_first");
    await seedOwnLead("l_none", { campaignId: null });
    await seedOwnLead("l_second", { campaignId: "c_2" });
    const read = async (campaignId: string) => {
      const next = { afterId: "", campaignId, limit: 10, productId: "p_1", status: "new" } as const;
      const recent = { campaignId, limit: 10, statuses: ["new"] } as const;

      return [
        idsOf(await leads().listNextByStatus(next)),
        idsOf(await leads().listRecentByStatus(recent)).toSorted(),
        idsOf(await leads().list({ ...recent, organizationId: "t_1" })).toSorted(),
        await leads().countWithoutEngagement(campaignId),
      ];
    };

    const ofFirst = ["l_first", "l_none"];
    await expect(read("p_1")).resolves.toEqual([ofFirst, ofFirst, ofFirst, 2]);
    await expect(read("c_2")).resolves.toEqual([["l_second"], ["l_second"], ["l_second"], 1]);
  });
});

describe("LeadRepository.listPage on D1", () => {
  const NEIGHBOR = { campaignId: "p_2", organizationId: "t_2", productId: "p_2" };
  const LEADS_EACH = 18;
  const WORDS = ["ada", "50% off", "a_b", "o'neil", "ugur", "\u{1f525} bakery"];
  const KINDS = [
    "asking",
    "complaining",
    "describing",
    "engaging_own",
    "engaging",
    "job_change",
    "hiring",
    "funding",
    "launch",
  ] as const;

  interface ListedLead {
    campaignId: string;
    companyKey: string | null;
    contactKey: string;
    createdAt: Date;
    id: string;
    kind: (typeof KINDS)[number] | null;
    score: number;
    searchKey: string;
    sources: readonly string[];
    status: LeadPageInput["statuses"][number];
    storedStatus: LeadStatus;
  }

  type ShownView = Omit<LeadPageInput, "limit" | "organizationId" | "skip">;

  const view: fc.Arbitrary<ShownView> = fc.record({
    campaignIds: fc.subarray(["p_1", "c_2", "c_none"]),
    direction: fc.constantFrom("asc", "desc"),
    scores: fc.subarray([
      { below: 80, from: null },
      { below: 90, from: 80 },
      { below: null, from: 90 },
    ]),
    search: fc.option(fc.constantFrom(...WORDS, "%", "_", "'", "' OR 1=1 --", "a", "nobody")),
    setsSequencesApart: fc.boolean(),
    sort: fc.constantFrom("company", "contact", "found", "score", "signal", "status"),
    sources: fc.subarray([...SignalSourceSchema.options]),
    statuses: fc.subarray([...ShownLeadStatusSchema.options], { minLength: 1 }),
  });

  async function seedListed(owner: typeof OWNER, index: number): Promise<ListedLead> {
    const id = `${owner.organizationId}_${String(index).padStart(2, "0")}`;
    const kind = index % 7 === 0 ? null : pick(KINDS, index);
    const sources = [pick(SignalSourceSchema.options, index), pick(["x", "web"] as const, index)];
    const signalIds = [`${id}_top`, `${id}_other`];

    for (const [position, signalId] of signalIds.entries()) {
      await seedSignal(d1.client, signalId, { kind: "launch", source: sources[position] });
    }

    const companyKey = index % 3 === 0 ? null : pick(WORDS, index + 1);
    const contactKey = pick(WORDS, index);
    const campaignId =
      index % 4 === 0 && owner.productId === OWNER.productId ? "c_2" : owner.campaignId;
    const lead = {
      companyKey,
      contactKey,
      createdAt: new Date(LONG_AGO.getTime() + (index % 5)),
      searchKey: [contactKey, companyKey ?? ""].join("\n"),
      status: pick(LeadStatusSchema.options, index),
    };
    const score = 76 + ((index * 5) % 20);
    await seedLead(d1.client, id, owner, {
      ...lead,
      campaignId: index % 5 === 0 && campaignId === owner.productId ? null : campaignId,
      topScore: score,
      topSignalId: kind === null ? null : signalIds[0],
    });

    for (const signalId of kind === null ? [] : signalIds) {
      const isTop = signalId === signalIds[0];
      const grade = { ...owner, leadId: id, signalId };
      await d1.client.signalGrade.createMany({
        data: [
          ...(campaignId === owner.campaignId ? [] : [{ ...grade, kind: "launch" as const }]),
          { ...grade, campaignId, kind: isTop ? kind : "asking" },
        ],
      });
    }

    const isInSequence = index % 3 === 1;

    if (isInSequence || index % 3 === 2) {
      const place = isInSequence ? { stepId: "step" } : { endLine: "root" };
      await d1.client.sequenceLead.create({
        data: { campaignId, enteredAt: LONG_AGO, leadId: id, ...place },
      });
    }

    const status =
      isInSequence && ["contacted", "meeting", "ready", "replied"].includes(lead.status)
        ? "in_sequence"
        : lead.status;

    return {
      ...lead,
      campaignId,
      id,
      kind,
      score,
      sources: kind === null ? [] : sources,
      status,
      storedStatus: lead.status,
    };
  }

  const STATUSES_IN_ORDER = [
    "new",
    "ready",
    "in_sequence",
    ...LeadStatusSchema.options.slice(2),
  ] as const;

  function shownStatusOf(
    { status, storedStatus }: ListedLead,
    { setsSequencesApart }: Pick<ShownView, "setsSequencesApart">,
  ): LeadPageInput["statuses"][number] {
    return setsSequencesApart ? status : storedStatus;
  }

  function sortValue(lead: ListedLead, view: ShownView): number | string | null {
    switch (view.sort) {
      case "company":
        return lead.companyKey;
      case "contact":
        return lead.contactKey;
      case "found":
        return lead.createdAt.getTime();
      case "score":
        return lead.score;
      case "signal":
        return lead.kind === null ? null : KINDS.indexOf(lead.kind);
      case "status":
        return STATUSES_IN_ORDER.indexOf(shownStatusOf(lead, view));
    }
  }

  function expectedIds(listed: readonly ListedLead[], view: ShownView): string[] {
    const { campaignIds, direction, scores, search, sources, statuses } = view;
    const sign = direction === "asc" ? 1 : -1;

    return idsOf(
      listed
        .filter(
          (lead) =>
            statuses.includes(shownStatusOf(lead, view)) &&
            (campaignIds.length === 0 || campaignIds.includes(lead.campaignId)) &&
            (search === null || lead.searchKey.includes(search)) &&
            (sources.length === 0 || sources.some((source) => lead.sources.includes(source))) &&
            (scores.length === 0 ||
              scores.some(
                ({ below, from }) =>
                  lead.score >= (from ?? -Infinity) && lead.score < (below ?? Infinity),
              )),
        )
        .toSorted((left, right) => {
          const [a, b] = [sortValue(left, view), sortValue(right, view)];
          const missing = Number(a === null) - Number(b === null);
          const compared = a === b || a === null || b === null ? 0 : a < b ? -sign : sign;
          const newest = right.createdAt.getTime() - left.createdAt.getTime();

          return missing || compared || newest || (left.id < right.id ? -1 : 1);
        }),
    );
  }

  it(
    "pages through exactly the organization's own leads that fit, in order, for any search, filter and sort",
    async () => {
      const own: ListedLead[] = [];
      await seedSecondCampaign();

      for (let index = 0; index < LEADS_EACH; index += 1) {
        own.push(await seedListed(OWNER, index));
        await seedListed(NEIGHBOR, index);
      }

      await fc.assert(
        fc.asyncProperty(view, async (shown) => {
          const page = { ...shown, limit: LEADS_EACH / 2, organizationId: OWNER.organizationId };
          const pages = [
            await leads().listPage({ ...page, skip: 0 }),
            await leads().listPage({ ...page, skip: page.limit }),
          ];
          const counts = shown.setsSequencesApart
            ? await leads().countShown(page)
            : { ...(await leads().countMatching(page)), in_sequence: 0 };
          const expected = expectedIds(own, shown);

          expect(idsOf(pages.flat())).toEqual(expected);
          expect(shown.statuses.reduce((sum, status) => sum + counts[status], 0)).toBe(
            expected.length,
          );
        }),
        { numRuns: 60 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("names the leads that a sequence goes on for", async () => {
    await seedOwnLead("l_on", { status: "contacted" });
    await seedOwnLead("l_won", { status: "won" });
    await seedOwnLead("l_over", { status: "ready" });
    await seedOwnLead("l_never", { status: "ready" });
    const place = { campaignId: "p_1", enteredAt: LONG_AGO };
    await d1.client.sequenceLead.createMany({
      data: [
        { ...place, leadId: "l_on", stepId: "step" },
        { ...place, leadId: "l_won", stepId: "step" },
        { ...place, endLine: "root", leadId: "l_over" },
      ],
    });

    await expect(
      leads().listInSequence(["l_on", "l_won", "l_over", "l_never", "l_gone"]),
    ).resolves.toEqual(["l_on"]);
  });

  it("names a lead who replied only once they have moved on to the next step", async () => {
    await seedOwnLead("l_1", { status: "replied" });
    const own = { campaignId: "p_1", leadId: "l_1" };
    await d1.client.sequenceLead.create({ data: { ...own, enteredAt: LONG_AGO, stepId: "step" } });
    const { id } = await d1.client.leadStep.create({
      data: {
        ...own,
        answer: "replied",
        arrivedAt: LONG_AGO,
        dueAt: LONG_AGO,
        state: "done",
        stepId: "step",
        type: "email",
        waitsUntil: LONG_AGO,
      },
    });
    await expect(leads().listInSequence(["l_1"])).resolves.toEqual([]);

    await d1.client.leadStep.update({ where: { id }, data: { leftAt: LONG_AGO } });
    await expect(leads().listInSequence(["l_1"])).resolves.toEqual(["l_1"]);
  });

  it("leaves out a lead that is deleted while a page is read", async () => {
    await seedOwnLead("l_gone", { status: "ready" });
    await seedOwnLead("l_kept", { status: "ready" });
    const page = { direction: "desc", limit: 25, search: null, skip: 0, sort: "found" } as const;
    const filters = { campaignIds: [], scores: [], sources: [], statuses: ["ready"] } as const;

    const listed = await leads().listPage(
      { ...page, ...filters, organizationId: "t_1", setsSequencesApart: false },
      {
        $executeRaw: async (query) => d1.client.$executeRaw(query),
        $queryRaw: async <T>(query: Prisma.Sql): Promise<T> => {
          const ids = await d1.client.$queryRaw<T>(query);
          await d1.client.lead.delete({ where: { id: "l_gone" } });
          return ids;
        },
        lead: d1.client.lead,
      },
    );

    expect(idsOf(listed)).toEqual(["l_kept"]);
  });

  it("reads only the organization's part of an index for every sort, however much is filtered", async () => {
    const match = {
      campaignIds: ["p_1", "c_2"],
      organizationId: "t_1",
      scores: [{ below: 90, from: 80 }],
      search: "a%",
      sources: ["x", "web"],
    } as const;
    const plans = await readPlans(d1, async () => {
      for (const sort of ["company", "contact", "found", "score", "signal", "status"] as const) {
        for (const direction of ["asc", "desc"] as const) {
          const page = { direction, limit: 25, skip: 25, sort, statuses: ["new", "won"] } as const;
          await leads().listPage({ ...match, ...page, setsSequencesApart: false });
          await leads().listPage({ ...match, ...page, setsSequencesApart: true });
        }
      }

      await leads().countMatching(match);
      await leads().countShown(match);
    });

    expect(plans).toHaveLength(26);
    for (const plan of plans) {
      expect(plan[0]).toMatch(
        /^SEARCH l USING .*INDEX lead_organizationId_\w+ \(organizationId=\?/,
      );
      expect(plan.filter((step) => step.startsWith("SCAN"))).toEqual([]);
    }
  });
});

describe("LeadRepository keys on D1", () => {
  const KEYS_AT = new Date("2026-06-01T00:00:00.000Z");
  const LATER = new Date("2026-06-01T00:00:00.001Z");
  const EARLIER = new Date("2026-05-31T23:59:59.999Z");
  const KEYS = { keysAt: KEYS_AT, keysVersion: 2 };
  const KEYED = { ...KEYS, updatedAt: EARLIER };

  it("lists the leads without keys first, then those changed since, or whose person, company or rules did", async () => {
    await seedSignal(d1.client, "s_new_job", { companyDomain: "nova.example", kind: "job_change" });
    await d1.client.company.createMany({
      data: [
        { id: "c_employer", updatedAt: LATER },
        { id: "c_named", updatedAt: LATER },
        { id: "c_of_contact", updatedAt: LATER },
        { domain: "nova.example", id: "c_new", updatedAt: LATER },
        { id: "c_page", linkedinUrl: "https://linkedin.com/company/orbit", updatedAt: LATER },
        { id: "c_same", updatedAt: EARLIER },
      ],
    });
    await seedPerson(d1.client, "changed", { updatedAt: KEYS_AT });
    await seedPerson(d1.client, "employed", { companyId: "c_employer", updatedAt: EARLIER });
    await seedPerson(d1.client, "same", { companyId: "c_same", updatedAt: EARLIER });
    await seedPerson(d1.client, "contact", { companyId: "c_of_contact", updatedAt: EARLIER });
    await seedOwnLead("l_1_changed", { ...KEYED, personId: "changed" });
    await seedOwnLead("l_2_employed", { ...KEYED, personId: "employed" });
    await seedOwnLead("l_3_new_job", { ...KEYED, topSignalId: "s_new_job" });
    await seedOwnLead("l_4_page", {
      ...KEYED,
      personKey: "https://linkedin.com/company/orbit",
    });
    await seedOwnLead("l_5_same", { ...KEYED, personId: "same", topSignalId: "s_1" });
    await seedOwnLead("l_6_none");
    await seedOwnLead("l_7_contact", { ...KEYED, contactPersonId: "changed" });
    await seedOwnLead("l_8_contact_employed", {
      contactPersonId: "contact",
      ...KEYED,
      personId: "same",
    });
    await seedOwnLead("l_9_older_rules", { ...KEYED, keysVersion: 1 });
    await seedOwnLead("m_1_before_versions", { keysAt: KEYS_AT, updatedAt: EARLIER });
    await seedOwnLead("m_2_renamed", { ...KEYS, updatedAt: LATER });
    await seedOwnLead("m_3_named_employer", { ...KEYED, namedCompanyId: "c_named" });

    const stale = await leads().listWithStaleKeys({ keysVersion: 2, limit: 20 });

    expect(idsOf(stale)).toEqual([
      "l_6_none",
      "l_1_changed",
      "l_2_employed",
      "l_3_new_job",
      "l_4_page",
      "l_7_contact",
      "l_8_contact_employed",
      "l_9_older_rules",
      "m_1_before_versions",
      "m_2_renamed",
      "m_3_named_employer",
    ]);
    expect(idsOf(await leads().listWithStaleKeys({ keysVersion: 2, limit: 1 }))).toEqual([
      "l_6_none",
    ]);
  });

  it("lists a changed lead until its keys are at least as new as the change, and saving them is no change", async () => {
    const listed = async () =>
      idsOf(await leads().listWithStaleKeys({ keysVersion: 2, limit: 10 }));
    const save = async (keysAt: Date) =>
      leads().saveKeys([{ companyKey: null, contactKey: "robin", id: "l_1", searchKey: "robin" }], {
        keysAt,
        keysVersion: 2,
      });
    await seedOwnLead("l_1", { updatedAt: KEYS_AT });

    await save(EARLIER);
    await expect(listed()).resolves.toEqual(["l_1"]);

    for (const keysAt of [KEYS_AT, LATER]) {
      await save(keysAt);
      await expect(listed()).resolves.toEqual([]);
    }

    await expect(leads().findById("l_1")).resolves.toMatchObject({ updatedAt: KEYS_AT });
  });

  it("saves the keys of more leads than one statement can name, and changes nothing else", async () => {
    const ids = Array.from({ length: D1_MAX_BOUND_PARAMETERS + 1 }, (_, index) => `l_${index}`);
    await d1.client.lead.createMany({
      data: ids.map((id) => ({ ...OWNER, id, messages: {}, personKey: id, topScore: 80 })),
    });
    const before = await d1.client.lead.findMany({ orderBy: { id: "asc" } });

    await leads().saveKeys(
      ids.map((id) => ({
        companyKey: id === "l_0" ? null : "o'neil \u{1f525}",
        contactKey: id,
        id,
        searchKey: `${id}\n"quoted"`,
      })),
      KEYS,
    );

    await expect(d1.client.lead.findMany({ orderBy: { id: "asc" } })).resolves.toEqual(
      before.map((lead) => ({
        ...lead,
        companyKey: lead.id === "l_0" ? null : "o'neil \u{1f525}",
        contactKey: lead.id,
        ...KEYS,
        searchKey: `${lead.id}\n"quoted"`,
      })),
    );
  });
});

describe("LeadRepository.listContactSearches on D1", () => {
  it("lists the latest searches on one person's leads, and on nobody else's", async () => {
    const searchOn = async (id: string, personId: string, day: number) => {
      const at = new Date(Date.UTC(2026, 2, day));
      await seedOwnLead(id, { contactSearchedAt: at, personId });
      await leads().update(id, {
        contactSearches: { [id]: { at: at.toISOString(), personId: "found", unfinishedAt: "web" } },
      });
    };
    await seedPerson(d1.client, "ada", { profileUrl: ADA });
    await seedPerson(d1.client, "bo");
    await searchOn("l_first", "ada", 1);
    await searchOn("l_third", "ada", 3);
    await searchOn("l_second", "ada", 2);
    await searchOn("l_other", "bo", 4);
    await seedOwnLead("l_never", { personId: "ada" });

    const listed = await leads().listContactSearches("ada", 2);

    expect(listed.map((searches) => Object.keys(searches))).toEqual([["l_third"], ["l_second"]]);
    expect(listed[0]?.["l_third"]).toMatchObject({ personId: "found", unfinishedAt: "web" });
  });
});

describe("LeadRepository.deleteByProfileUrl on D1", () => {
  it("counts and deletes a person's leads by any key or by profile, and counts only the leads", async () => {
    await seedPerson(d1.client, "ada", { profileUrl: ADA });
    await seedPerson(d1.client, "bo");
    await seedOwnLead("l_key", { personKey: ADA });
    await seedOwnLead("l_handle", { personKey: "linkedin:ada" });
    await seedLead(
      d1.client,
      "l_person",
      { organizationId: "t_2", productId: "p_2" },
      { personId: "ada" },
    );
    await seedOwnLead("l_bo", { personId: "bo" });
    await seedOwnLead("l_unknown");
    await d1.client.leadEvent.createMany({
      data: [
        { organizationId: "t_1", leadId: "l_key", type: "created" },
        { organizationId: "t_1", leadId: "l_key", type: "ready" },
        { organizationId: "t_2", leadId: "l_person", type: "created" },
      ],
    });

    await expect(leads().listByProfileUrl(ADA)).resolves.toHaveLength(2);
    await expect(leads().listByProfileUrl(ADA, ["linkedin:ada"])).resolves.toHaveLength(3);
    await expect(leads().deleteByProfileUrl(ADA, ["linkedin:ada"])).resolves.toBe(3);

    const left = await d1.client.lead.findMany({ select: { id: true }, orderBy: { id: "asc" } });
    expect(idsOf(left)).toEqual(["l_bo", "l_unknown"]);
    await expect(leads().deleteByProfileUrl(ADA)).resolves.toBe(0);
  });

  it("deletes only the given leads, and of those only the ones that still are the person's", async () => {
    const ids = Array.from({ length: 120 }, (_, index) => `l_${String(index)}`);

    for (const id of [...ids, "l_later", "l_changed"]) {
      await seedOwnLead(id, { editedLinkedinUrl: ADA });
    }

    await d1.client.lead.update({ data: { editedLinkedinUrl: null }, where: { id: "l_changed" } });

    await expect(leads().deleteByProfileUrl(ADA, [], [])).resolves.toBe(0);
    await expect(leads().deleteByProfileUrl(ADA, [], [...ids, "l_changed"])).resolves.toBe(120);
    const left = await d1.client.lead.findMany({ select: { id: true }, orderBy: { id: "asc" } });
    expect(idsOf(left)).toEqual(["l_changed", "l_later"]);
  });

  it("counts and deletes the leads whose typed profile or found contact is that person", async () => {
    const other = { organizationId: "t_2", productId: "p_2" };
    const linkedin = "https://linkedin.com/in/ada";
    const x = "https://x.com/ada";
    await seedPerson(d1.client, "ada", { linkedinUrl: linkedin, profileUrl: linkedin });
    await seedPerson(d1.client, "bo");
    await seedOwnLead("l_found", { contactPersonId: "ada", personId: "bo" });
    await seedOwnLead("l_typed", { editedLinkedinUrl: linkedin });
    await seedLead(d1.client, "l_typed_2", other, { editedLinkedinUrl: linkedin });
    await seedOwnLead("l_typed_x", { editedXUrl: x });
    await seedOwnLead("l_bo", { contactPersonId: "bo", editedLinkedinUrl: `${linkedin}-2` });

    await expect(leads().listByProfileUrl(linkedin)).resolves.toHaveLength(3);
    await expect(leads().deleteByProfileUrl(linkedin)).resolves.toBe(3);
    await expect(leads().listByProfileUrl(x)).resolves.toHaveLength(1);
    await expect(leads().deleteByProfileUrl(x)).resolves.toBe(1);
    await expect(d1.client.lead.findMany({ select: { id: true } })).resolves.toEqual([
      { id: "l_bo" },
    ]);
  });
});
