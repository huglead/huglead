import { LeadStatusSchema, type LeadStatus, type LeadSummaryDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import {
  addChangedLead,
  canReject,
  rejectionNoteProblem,
  rejectionReasonOf,
  withChangedLeads,
  type ChangedLead,
} from "../../src/lib/changed-leads";
import { leadDetailsFixture } from "../support/lead-preview-fixture";

const BEFORE = 1;
const CHANGE = 2;
const AFTER = 3;

function lead(id: string, status: LeadStatus = "ready"): LeadSummaryDto {
  return {
    campaign: { id: "studios", name: "Design studios" },
    company: null,
    companyLogoUrl: null,
    foundAt: "2026-12-25T08:00:00.000Z",
    hasPerson: true,
    id,
    lacksMessage: false,
    name: id,
    photoUrl: null,
    rejectionCode: null,
    rejectionReason: null,
    role: null,
    score: 80,
    signal: null,
    signalCount: 1,
    status,
    whyNow: null,
  };
}

function rejected(id: string): LeadSummaryDto {
  return { ...lead(id, "rejected"), rejectionReason: "A student" };
}

const first = lead("first");
const second = lead("second");
const third = lead("third");
const list = [first, second, third];
const LISTED = { leads: list, start: 0 };

function change(...leads: LeadSummaryDto[]): ChangedLead[] {
  return leads.reduce<ChangedLead[]>(
    (changed, next) => addChangedLead(changed, LISTED, next, CHANGE),
    [],
  );
}

describe("leads the founder just decided on", () => {
  it("shows a rejection at once, and keeps the row in its place when the list drops it", () => {
    const changed = change(rejected("second"));

    expect(withChangedLeads({ fetchedAt: BEFORE, leads: list, start: 0 }, changed)).toEqual([
      first,
      rejected("second"),
      third,
    ]);
    expect(
      withChangedLeads({ fetchedAt: AFTER, leads: [first, third], start: 0 }, changed),
    ).toEqual([first, rejected("second"), third]);
  });

  it("keeps several rows in their order, also when nothing else is left", () => {
    const changed = change(rejected("third"), rejected("first"));

    expect(withChangedLeads({ fetchedAt: AFTER, leads: [second], start: 0 }, changed)).toEqual([
      rejected("first"),
      second,
      rejected("third"),
    ]);
    expect(withChangedLeads({ fetchedAt: AFTER, leads: [], start: 0 }, changed)).toEqual([
      rejected("first"),
      rejected("third"),
    ]);
  });

  it("shows an undone rejection until the list has the lead again, then what the list says", () => {
    const changed = addChangedLead(change(rejected("second")), LISTED, second, CHANGE);
    const contacted = lead("second", "contacted");

    expect(
      withChangedLeads({ fetchedAt: BEFORE, leads: [first, third], start: 0 }, changed),
    ).toEqual(list);
    expect(
      withChangedLeads({ fetchedAt: AFTER, leads: [first, contacted, third], start: 0 }, changed),
    ).toEqual([first, contacted, third]);
    expect(
      withChangedLeads({ fetchedAt: AFTER, leads: [first, third], start: 0 }, changed),
    ).toEqual([first, third]);
  });

  it("puts what is left of an empty page behind the page that is shown instead", () => {
    const start = list.length;
    const page = { leads: [lead("fourth"), lead("fifth")], start };
    const changed = ["fifth", "fourth"].reduce<ChangedLead[]>(
      (known, id) => addChangedLead(known, page, rejected(id), CHANGE),
      [],
    );

    expect(withChangedLeads({ fetchedAt: AFTER, leads: list, start: 0 }, changed)).toEqual([
      ...list,
      rejected("fourth"),
      rejected("fifth"),
    ]);
    expect(withChangedLeads({ fetchedAt: AFTER, leads: [], start }, changed)).toEqual([
      rejected("fourth"),
      rejected("fifth"),
    ]);
  });

  it("says at once that a sequence has a lead, or no longer has them", () => {
    const sequence = { campaignId: "studios", isRunning: true, turn: null };
    const inSequence = { ...second, isInSequence: true };
    const details = { ...leadDetailsFixture(), ...second };
    const [started] = addChangedLead([], LISTED, { ...details, sequence }, CHANGE);
    const [ended] = addChangedLead(
      [],
      { leads: [inSequence], start: 0 },
      { ...details, sequence: { ...sequence, isRunning: false }, status: "contacted" },
      CHANGE,
    );
    const [decided] = addChangedLead([], { leads: [inSequence], start: 0 }, inSequence, CHANGE);

    expect(started?.lead).toMatchObject({ isInSequence: true, status: "ready" });
    expect(ended?.lead).toMatchObject({ isInSequence: false, status: "contacted" });
    expect(decided?.lead.isInSequence).toBe(true);
  });

  it("ignores a lead that is not in the list", () => {
    expect(addChangedLead([], LISTED, rejected("unknown"), CHANGE)).toEqual([]);
  });
});

describe("canReject", () => {
  it("offers it until the lead is rejected, hidden or a customer", () => {
    expect(LeadStatusSchema.options.filter(canReject)).toEqual([
      "new",
      "ready",
      "contacted",
      "replied",
      "meeting",
    ]);
  });
});

describe("rejectionReasonOf", () => {
  it.each([
    [null, null, null],
    ["wrong_role", null, "wrong_role"],
    [null, "A student", "other"],
    ["wrong_role", "A student", "wrong_role"],
  ] as const)(
    "reads the code %s and the text %s as %s",
    (rejectionCode, rejectionReason, chosen) => {
      expect(rejectionReasonOf({ rejectionCode, rejectionReason })).toBe(chosen);
    },
  );
});

describe("rejectionNoteProblem", () => {
  it.each([
    ["A student", null],
    ["n".repeat(200), null],
    [` ${"n".repeat(201)}`, "Use at most 200 characters."],
    [" \u200B ", "Write a reason."],
  ])("checks %j", (text, problem) => {
    expect(rejectionNoteProblem(text)).toBe(problem);
  });
});
