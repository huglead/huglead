import { leadSearch } from "@huglead/shared/constants";
import {
  AiScoreLevelSchema,
  LeadSortSchema,
  SignalSourceSchema,
  SortDirectionSchema,
  type LeadListDto,
} from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  clearedLeadFilters,
  countFoundLeads,
  countLeadFilters,
  defaultLeadsView,
  everyStatusCount,
  hasLeads,
  hasSeveralCampaigns,
  isFindingLeads,
  isNarrowed,
  leadsHref,
  leadStatusTabs,
  matchingStatusCount,
  readLeadsView,
  shownLeadStatus,
  shownLeadStatuses,
  showsSeveralCampaigns,
  type LeadsView,
} from "../../src/lib/leads-view";

const STUDIOS = "4d9f6a0e-7c1b-4b59-9a3f-2f6f0f1f7a11";
const CLINICS = "0c8f1d52-3b6a-4a0e-9d57-6f2f0b7c4e21";
const NO_LEADS = {
  new: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  meeting: 0,
  won: 0,
  rejected: 0,
  hidden: 0,
};

const view: fc.Arbitrary<LeadsView> = fc.record({
  campaigns: fc.uniqueArray(fc.uuid(), { maxLength: 4 }),
  direction: fc.constantFrom(...SortDirectionSchema.options),
  leadId: fc.option(fc.uuid()),
  page: fc.integer({ min: 1, max: 10_000 }),
  scores: fc.subarray(AiScoreLevelSchema.options),
  search: fc
    .string({
      maxLength: leadSearch.MAX_LENGTH / 2,
      unit: fc.constantFrom("a", "Ğ", " ", "%", "&", "+", ",", "'", "🔥"),
    })
    .map((text) => text.trim()),
  sort: fc.constantFrom(...LeadSortSchema.options),
  sources: fc.subarray(SignalSourceSchema.options),
  statuses: fc.subarray([...shownLeadStatuses]),
});

describe("the address of the leads page", () => {
  it("reads back every view it writes", () => {
    fc.assert(
      fc.property(view, (shown) => {
        const { pathname, searchParams } = new URL(leadsHref("acme", shown), "https://app.test");

        expect(pathname).toBe("/acme");
        expect(readLeadsView(searchParams)).toEqual(shown);
      }),
    );
  });

  it.each<[Partial<LeadsView>, string]>([
    [{}, "/acme"],
    [{ direction: "asc" }, "/acme?dir=asc"],
    [{ sort: "contact", direction: "asc" }, "/acme?sort=contact"],
    [{ sort: "contact" }, "/acme?sort=contact&dir=desc"],
    [
      { page: 3, search: "o'neil & co", sources: ["reddit", "x"], statuses: ["ready"] },
      "/acme?q=o%27neil+%26+co&status=ready&source=reddit,x&page=3",
    ],
    [
      { campaigns: [STUDIOS, CLINICS], sources: ["x"] },
      `/acme?source=x&campaign=${STUDIOS},${CLINICS}`,
    ],
  ])("writes %j without what is the default", (change, href) => {
    expect(leadsHref("acme", { ...defaultLeadsView, ...change })).toBe(href);
  });

  it.each([
    "page=0",
    "page=two",
    "page=1.5",
    "status=gone",
    "status=",
    "score=4",
    "source=email",
    "campaign=",
    "campaign=clinics",
    "sort=name",
    "dir=up",
    "q=",
    "q=+++",
    "lead=",
    "unknown=1",
  ])("opens the first page of all leads for %s", (search) => {
    expect(readLeadsView(new URLSearchParams(search))).toEqual(defaultLeadsView);
  });

  it("keeps the known values of a list, each once and in one order", () => {
    const { sources, statuses } = readLeadsView(
      new URLSearchParams("source=x,email,reddit,x&status=won,gone,ready"),
    );

    expect({ sources, statuses }).toEqual({
      sources: ["reddit", "x"],
      statuses: ["ready", "won"],
    });
  });

  it("keeps each campaign once, and nothing that isn't an id", () => {
    const { campaigns } = readLeadsView(
      new URLSearchParams({ campaign: [CLINICS, "studios", STUDIOS, CLINICS].join(",") }),
    );

    expect(campaigns).toEqual([CLINICS, STUDIOS]);
  });

  it("keeps no more of a search than the api takes", () => {
    const { search } = readLeadsView(new URLSearchParams({ q: "a".repeat(200) }));

    expect(search).toHaveLength(leadSearch.MAX_LENGTH);
  });
});

describe("what narrows the leads", () => {
  it.each<{ change: Partial<LeadsView>; filters: number; narrowed: boolean }>([
    { change: {}, filters: 0, narrowed: false },
    { change: { page: 2, sort: "found" }, filters: 0, narrowed: false },
    { change: { statuses: ["ready"] }, filters: 1, narrowed: false },
    { change: { statuses: ["ready", "won"] }, filters: 1, narrowed: true },
    { change: { search: "ada" }, filters: 0, narrowed: true },
    { change: { scores: ["3"] }, filters: 1, narrowed: true },
    { change: { sources: ["x", "web"], statuses: ["ready"] }, filters: 2, narrowed: true },
    { change: { campaigns: [CLINICS] }, filters: 1, narrowed: true },
  ])("counts $filters filters for $change", ({ change, filters, narrowed }) => {
    const shown = { ...defaultLeadsView, ...change };

    expect(countLeadFilters(shown)).toBe(filters);
    expect(isNarrowed(shown)).toBe(narrowed);
  });

  it("is gone once the filters and the search are cleared", () => {
    fc.assert(
      fc.property(view, (shown) => {
        const cleared = { ...shown, ...clearedLeadFilters, search: "" };

        expect(countLeadFilters(cleared)).toBe(0);
        expect(isNarrowed(cleared)).toBe(false);
      }),
    );
  });
});

describe("shownLeadStatus", () => {
  it.each<[LeadsView["statuses"], string | null]>([
    [[], null],
    [["ready"], "ready"],
    [["ready", "won"], null],
  ])("reads %j as %j", (statuses, status) => {
    expect(shownLeadStatus({ statuses })).toBe(status);
  });
});

describe("hasLeads", () => {
  it.each([
    [NO_LEADS, false],
    [{ ...NO_LEADS, hidden: 1 }, true],
  ])("says for %j %s", (counts, expected) => {
    expect(hasLeads({ counts })).toBe(expected);
  });

  it("knows of leads who are all in a sequence", () => {
    const inSequence = { count: 2, matching: 0 };

    expect(hasLeads({ counts: NO_LEADS, inSequence })).toBe(true);
    expect(hasLeads({ counts: NO_LEADS, inSequence: { ...inSequence, count: 0 } })).toBe(false);
  });
});

describe("the campaigns of a list", () => {
  const studios = { id: STUDIOS, name: "Design studios" };
  const clinics = { id: CLINICS, name: "Dental clinics" };

  it.each([
    { all: [studios], picked: [], several: false, shown: false },
    { all: [studios, clinics], picked: [], several: true, shown: true },
    { all: [studios, clinics], picked: [CLINICS], several: true, shown: false },
    { all: [studios, clinics], picked: [STUDIOS, CLINICS], several: true, shown: true },
  ])("are several: $several, shown: $shown for $picked", ({ all, picked, several, shown }) => {
    expect(hasSeveralCampaigns({ campaigns: all })).toBe(several);
    expect(showsSeveralCampaigns({ campaigns: all }, { campaigns: picked })).toBe(shown);
  });
});

describe("isFindingLeads", () => {
  it.each<{ activity: LeadListDto["activity"]; preparing: number; expected: boolean }>([
    { activity: "reading_website", preparing: 0, expected: true },
    { activity: "searching", preparing: 0, expected: true },
    { activity: "watching", preparing: 1, expected: true },
    { activity: "watching", preparing: 0, expected: false },
    { activity: "paused", preparing: 0, expected: false },
  ])("is $expected while $activity with $preparing being prepared", (state) => {
    const counts = { ...NO_LEADS, new: state.preparing };
    const list = {
      activity: state.activity,
      campaigns: [],
      setupIssue: null,
      counts,
      matching: counts,
      leads: [],
      page: 1,
      pageSize: 25,
      total: 0,
    };

    expect(isFindingLeads(list)).toBe(state.expected);
  });
});

describe("countFoundLeads", () => {
  it("counts every lead but the rejected and the hidden ones", () => {
    const counts = {
      new: 1,
      ready: 2,
      contacted: 4,
      replied: 8,
      meeting: 16,
      won: 32,
      rejected: 64,
      hidden: 128,
    };

    expect(countFoundLeads(matchingStatusCount({ matching: counts }))).toBe(63);
    expect(
      countFoundLeads(
        matchingStatusCount({ inSequence: { count: 1024, matching: 256 }, matching: counts }),
      ),
    ).toBe(63 + 256);
  });
});

describe("leadStatusTabs", () => {
  it.each<{
    counts: Partial<LeadListDto["counts"]>;
    expected: string[];
    shown: LeadsView["statuses"];
    when: string;
  }>([
    { when: "there are no leads", counts: {}, shown: [], expected: [] },
    { when: "all leads have one status", counts: { ready: 3 }, shown: [], expected: ["ready"] },
    {
      when: "leads have two statuses",
      counts: { contacted: 1, ready: 3 },
      shown: [],
      expected: ["ready", "contacted"],
    },
    {
      when: "the only leads are rejected, which All leaves out",
      counts: { rejected: 2 },
      shown: [],
      expected: ["rejected"],
    },
    {
      when: "some leads don't match the targeting",
      counts: { hidden: 2, ready: 1, rejected: 1 },
      shown: [],
      expected: ["ready", "rejected", "hidden"],
    },
    {
      when: "a shown status has just lost its last lead",
      counts: { contacted: 1 },
      shown: ["ready"],
      expected: ["ready", "contacted"],
    },
  ])("offers $expected when $when", ({ counts, expected, shown }) => {
    expect(leadStatusTabs({ counts: { ...NO_LEADS, ...counts } }, { statuses: shown })).toEqual(
      expected,
    );
  });

  it("offers the leads in a sequence between the ready and the contacted ones", () => {
    const list = {
      counts: { ...NO_LEADS, contacted: 2, ready: 3 },
      inSequence: { count: 4, matching: 0 },
    };

    expect(leadStatusTabs(list, { statuses: [] })).toEqual(["ready", "in_sequence", "contacted"]);
    expect(everyStatusCount(list)).toMatchObject({ contacted: 2, in_sequence: 4, ready: 3 });
  });

  it("says nothing of sequences while nobody is in one", () => {
    const list = { counts: { ...NO_LEADS, ready: 3 }, inSequence: { count: 0, matching: 0 } };

    expect(leadStatusTabs(list, { statuses: [] })).toEqual(["ready"]);
  });
});
