import { companySizes, companyTypes, industries, targetLocations } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Employer } from "../../../../src/engine/targeting/employer.js";
import {
  isFitting,
  isMismatch,
  type LookedUpFacts,
} from "../../../../src/engine/targeting/mismatch.js";
import type { Targets } from "../../../../src/engine/targeting/targets.js";
import { NO_TARGETS } from "../../../helpers/targets.js";

type CompanyFacts = NonNullable<LookedUpFacts["company"]>;

const UNKNOWN_COMPANY: CompanyFacts = {
  country: null,
  industry: null,
  location: null,
  size: null,
  type: null,
};

const TARGETED: Targets = {
  targetCompanySizes: ["51-200", "201-500"],
  targetCompanyTypes: ["Private company"],
  targetIndustries: ["Software"],
  targetLocations: ["Germany", "North America"],
  targetTitles: ["Operations manager"],
};

function facts(company: Partial<CompanyFacts>, location: string | null = null): LookedUpFacts {
  return { company: { ...UNKNOWN_COMPANY, ...company }, person: { location } };
}

const fitting = facts(
  {
    country: "DE",
    industry: "Software Development",
    size: "51-200",
    type: "Privately Held",
  },
  "Berlin, Germany",
);

const anyFact = fc.option(
  fc.oneof(
    fc.string(),
    fc.constantFrom("France", "FR", "Restaurants", "10001+", "Public Company", "Orbit"),
  ),
);
const anyCompany = fc.record({
  country: anyFact,
  industry: anyFact,
  location: anyFact,
  size: anyFact,
  type: anyFact,
});
const anyTargets = fc.record({
  targetCompanySizes: fc.subarray([...companySizes]),
  targetCompanyTypes: fc.subarray([...companyTypes]),
  targetIndustries: fc.subarray([...industries]),
  targetLocations: fc.subarray([...targetLocations]),
  targetTitles: fc.array(fc.string()),
});

describe("isMismatch", () => {
  it.each<{ facts: LookedUpFacts; what: string }>([
    { what: "both countries", facts: facts({ country: "FR" }, "Lyon, France") },
    { what: "the country of the company", facts: facts({ country: "France" }) },
    { what: "the place of the company", facts: facts({ location: "Paris, France" }) },
    { what: "the country of the person", facts: facts({}, "Lyon, France") },
    { what: "the industry", facts: facts({ industry: "Hospitals and Health Care" }) },
    { what: "the size", facts: facts({ size: "11-50" }) },
    { what: "an exact headcount", facts: facts({ size: "12,000" }) },
    { what: "the type", facts: facts({ type: "Public Company" }) },
    {
      what: "one fact while all the others fit",
      facts: facts({ ...fitting.company, size: "10001+" }, "Berlin, Germany"),
    },
  ])("hides a lead when $what is known and outside", (lead) => {
    expect(isMismatch(lead.facts, TARGETED)).toBe(true);
  });

  it.each<{ facts: LookedUpFacts; what: string }>([
    { what: "everything fits", facts: fitting },
    { what: "nothing is known about the company", facts: facts({}) },
    { what: "there is no company", facts: { company: undefined, person: { location: null } } },
    { what: "there is no person and no company", facts: { company: undefined, person: null } },
    {
      what: "only the person is in a chosen place",
      facts: facts({ country: "FR" }, "Berlin, Germany"),
    },
    {
      what: "only the company is in a chosen place",
      facts: facts({ country: "DE" }, "Lyon, France"),
    },
    { what: "the place is a state, not a country", facts: facts({}, "Atlanta, Georgia") },
    { what: "the place ends in a shared code", facts: facts({}, "Gary, IN") },
    { what: "a district is named too", facts: facts({}, "Back Bay, Boston, MA") },
    { what: "two states are named", facts: facts({}, "New York, NY, IL") },
    { what: "several cities are named", facts: facts({}, "London, New York, Singapore") },
    {
      what: "the company's place ends in a shared code",
      facts: facts({ location: "Venice Beach, Los Angeles, CO" }),
    },
    {
      what: "the company's own country and place disagree",
      facts: facts({ country: "FR", location: "Madrid, Spain" }),
    },
    { what: "the industry has no clear meaning", facts: facts({ industry: "Consumer Services" }) },
    { what: "the industry can mean a chosen one", facts: facts({ industry: "Computer Games" }) },
    { what: "the size cannot be read", facts: facts({ size: "a few hundred" }) },
    { what: "the size overlaps a chosen one", facts: facts({ size: "100-250" }) },
    { what: "the type is unclear", facts: facts({ type: "Partnership" }) },
  ])("keeps a lead when $what", (lead) => {
    expect(isMismatch(lead.facts, TARGETED)).toBe(false);
  });

  it("does not hide a lead in a chosen territory of another country", () => {
    const product = { ...TARGETED, targetLocations: ["Puerto Rico"] };

    expect(isMismatch(facts({}, "San Juan, PR, US"), product)).toBe(false);
    expect(isMismatch(facts({}, "Boston, MA, US"), product)).toBe(true);
  });

  it("does not hide a lead for another job title", () => {
    const person = { location: null, role: "Nurse" };

    expect(isMismatch({ company: undefined, person }, TARGETED)).toBe(false);
  });

  it("does not hide a lead for a chosen size it cannot read", () => {
    const product = { ...TARGETED, targetCompanySizes: ["huge"] };

    expect(isMismatch(facts({ size: "11-50" }), product)).toBe(false);
  });

  it("treats a private company as a possible startup", () => {
    const startups = { ...NO_TARGETS, targetCompanyTypes: ["Startup"] };

    expect(isMismatch(facts({ type: "Privately Held" }), startups)).toBe(false);
    expect(isMismatch(facts({ type: "Public Company" }), startups)).toBe(true);
  });

  it.each(["Privately Held", "Public Company", "Government Agency", "Nonprofit", "Educational"])(
    "treats a company of the type %j as a possible school",
    (type) => {
      const schools = { ...NO_TARGETS, targetCompanyTypes: ["Education"] };

      expect(isMismatch(facts({ type }), schools)).toBe(false);
    },
  );

  it.each([
    ["Educational", "Private company", false],
    ["Educational", "Nonprofit", false],
    ["Educational", "Government", false],
    ["Educational", "Startup", true],
    ["Educational", "Public company", true],
    ["Privately Held", "Nonprofit", true],
    ["Privately Held", "Government", true],
    ["Public Company", "Private company", true],
    ["Government Agency", "Private company", true],
    ["Nonprofit", "Private company", true],
  ])("answers for the type %j and the chosen type %j: %j", (type, chosen, expected) => {
    const product = { ...NO_TARGETS, targetCompanyTypes: [chosen] };

    expect(isMismatch(facts({ type }), product)).toBe(expected);
  });

  it("accepts any industry and any type with Other", () => {
    const open = {
      ...TARGETED,
      targetCompanyTypes: ["Government", "Other"],
      targetIndustries: ["Legal", "Other"],
    };

    expect(isMismatch(facts({ industry: "Restaurants", type: "Public Company" }), open)).toBe(
      false,
    );
  });

  it("hides nothing without targets, whatever was looked up", () => {
    fc.assert(
      fc.property(anyCompany, anyFact, (company, location) => {
        expect(isMismatch({ company, person: { location } }, NO_TARGETS)).toBe(false);
      }),
    );
  });

  it("never hides a lead nothing is known about, whatever is chosen", () => {
    fc.assert(
      fc.property(anyTargets, (chosen) => {
        expect(isMismatch({ company: undefined, person: null }, chosen)).toBe(false);
        expect(
          isMismatch({ company: undefined, person: { location: "Atlanta, Georgia" } }, chosen),
        ).toBe(false);
      }),
    );
  });
});

describe("isFitting", () => {
  const UNKNOWN: Employer = {
    domain: null,
    guess: null,
    headline: null,
    linkedinUrl: null,
    name: null,
    profileUrl: "https://linkedin.com/in/robin",
    recordedName: null,
  };
  const product = {
    competitors: [],
    name: "Nova Desk",
    ownAccounts: {
      companyLinkedinUrl: null,
      companyXHandle: null,
      confirmed: [],
      personalLinkedinUrl: null,
      personalXHandle: null,
    },
    url: null,
  };

  it("never takes somebody at an excluded company, whatever is chosen and looked up", () => {
    const atOrbit = fc.constantFrom<Partial<Employer>>(
      { name: "Orbit Labs" },
      { domain: "orbit.example", name: "Tern" },
      { name: "Tern", recordedName: "Orbit Labs" },
      { headline: "VP Sales at Orbit Labs" },
    );

    fc.assert(
      fc.property(
        fc.option(anyCompany, { nil: undefined }),
        atOrbit,
        anyTargets,
        fc.array(fc.string()),
        (company, employer, chosen, words) => {
          const facts = {
            account: null,
            company,
            employer: { ...UNKNOWN, ...employer },
            isThrowaway: false,
            person: null,
          };
          const exclusions = [...words, "Orbit Labs, Inc.", "https://orbit.example"];

          expect(isFitting(facts, { ...product, ...chosen, exclusions })).toBe(false);
        },
      ),
    );
  });
});
