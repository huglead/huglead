import { productLimits } from "@huglead/shared/constants";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  competitorIndex,
  competitorKeys,
  competitorLinks,
  competitorProblems,
  NO_COMPETITOR as EMPTY,
  isUnwatched,
  NO_PROBLEMS,
  typedCompetitor,
  type Competitor,
  type OwnCompany,
} from "../../src/lib/competitors";

const GLOBEX: Competitor = { ...EMPTY, name: "Globex, Inc.", domain: "globex.example" };
const INITECH: Competitor = {
  ...EMPTY,
  name: "Initech",
  linkedinUrl: "https://linkedin.com/company/initech",
};
const OWN: OwnCompany = {
  ownAccounts: {
    companyLinkedinUrl: "https://linkedin.com/company/fern-studio",
    companyXHandle: null,
    personalLinkedinUrl: null,
    personalXHandle: null,
    confirmed: [],
  },
  website: "https://www.fernstudio.example/",
};

describe("competitorIndex", () => {
  const GROUP: Competitor = { ...EMPTY, name: "Initech", domain: "initech.example" };
  const LISTED = [GLOBEX, GROUP, INITECH, { ...EMPTY, name: "Hooli" }];

  it.each<[string, Competitor, number]>([
    ["itself before a namesake", INITECH, 2],
    ["its page under a new name", { ...INITECH, domain: "initech.test", name: "ITC" }, 2],
    ["its website under a new name", { ...GLOBEX, name: "Globex Group" }, 0],
    ["its name once it has a page", { ...EMPTY, name: "Hooli Inc.", xHandle: "hooli" }, 3],
    ["nothing for a namesake elsewhere", { ...GLOBEX, domain: "globex.test" }, -1],
    ["nothing for another company", { ...EMPTY, name: "Acme" }, -1],
  ])("finds %s", (_case, competitor, index) => {
    expect(competitorIndex(LISTED, competitor)).toBe(index);
  });
});

describe("typedCompetitor", () => {
  it.each<[string, Partial<Competitor>]>([
    ["Globex", { name: "Globex" }],
    ["  Acme,   Inc. ", { name: "Acme, Inc." }],
    ["Globex.example", { domain: "globex.example", name: "Globex.example" }],
    [
      "https://www.globex.example/pricing?plan=1",
      { domain: "globex.example", name: "globex.example" },
    ],
    [
      "linkedin.com/company/Vandelay-Imports/about/",
      { linkedinUrl: "https://linkedin.com/company/vandelay-imports", name: "vandelay imports" },
    ],
    [
      "https://de.linkedin.com/company/m%C3%BCller-druck",
      { linkedinUrl: "https://linkedin.com/company/m%c3%bcller-druck", name: "m\u00fcller druck" },
    ],
  ])("reads %j", (text, competitor) => {
    expect(typedCompetitor(text)).toEqual({ ...EMPTY, ...competitor });
  });

  it.each([
    "",
    "   ",
    "linkedin.com/in/jane-doe",
    "x.com/globex",
    "jane@globex.example",
    "http://localhost:3000",
    "https://www.facebook.com/globex",
    `linkedin.com/company/${"a".repeat(productLimits.account.MAX_LENGTH)}`,
  ])("has no company in %j", (text) => {
    expect(typedCompetitor(text)).toBeNull();
  });

  it("answers nothing, or a competitor that can be saved as it is", () => {
    const text = fc.oneof(
      fc.string({ unit: "binary" }),
      fc.webUrl(),
      fc.string({ unit: "binary" }).map((page) => `linkedin.com/company/${page}`),
      fc.constantFrom("linkedin.com/company/%E0%A4%A", "linkedin.com/company/---"),
    );

    fc.assert(
      fc.property(text, (typed) => {
        const competitor = typedCompetitor(typed);
        const competitors = competitor === null ? [] : [competitor];

        expect(UpdateProductBodySchema.safeParse({ competitors }).data).toEqual({ competitors });
      }),
    );
  });
});

describe("competitorProblems", () => {
  const REPEATED = 'You already have "Globex, Inc.".';

  it.each<[string, Partial<Competitor>, object]>([
    ["the same website", { domain: "globex.example", name: "Other" }, { website: REPEATED }],
    ["the same name in other letters", { name: "GLOBEX" }, { name: REPEATED }],
    ["the same name with another legal form", { name: "Globex Ltd." }, { name: REPEATED }],
    [
      "the same page",
      { linkedinUrl: INITECH.linkedinUrl, name: "Other" },
      { linkedin: 'You already have "Initech".' },
    ],
    [
      "the same account in other letters",
      { name: "Other", xHandle: "initechhq" },
      { x: 'That\'s the X account of "Initech".' },
    ],
  ])("refuses a repeat: %s", (_case, company, problems) => {
    const others = [GLOBEX, { ...INITECH, xHandle: "InitechHQ" }];

    expect(competitorProblems({ ...EMPTY, ...company }, others, OWN)).toEqual({
      ...NO_PROBLEMS,
      ...problems,
    });
  });

  it.each<[string, Partial<Competitor>, Partial<Competitor>]>([
    [
      "another LinkedIn page",
      { linkedinUrl: "https://linkedin.com/company/mercury" },
      { linkedinUrl: "https://linkedin.com/company/mercury-bank" },
    ],
    ["another website", { domain: "mercury.example" }, { domain: "mercury-bank.example" }],
  ])("keeps two companies with one name apart by %s", (_case, left, right) => {
    const first = { ...EMPTY, name: "Mercury", ...left };
    const second = { ...EMPTY, name: "Mercury", ...right };

    expect(competitorProblems(second, [first], OWN)).toEqual(NO_PROBLEMS);
  });

  it.each<[Partial<Competitor>, object]>([
    [{ domain: "fernstudio.example" }, { website: "That's your own company." }],
    [{ domain: "shop.fernstudio.example" }, { website: "That's your own company." }],
    [
      { linkedinUrl: "https://linkedin.com/company/fern-studio" },
      { linkedin: "That's your own company." },
    ],
    [{ domain: "notfernstudio.example" }, {}],
  ])("refuses only the own company: %j", (company, problems) => {
    const competitor = { ...EMPTY, name: "Fern", ...company };

    expect(competitorProblems(competitor, [], OWN)).toEqual({ ...NO_PROBLEMS, ...problems });
    expect(competitorProblems(competitor, [], null)).toEqual(NO_PROBLEMS);
  });

  it.each(["companyXHandle", "personalXHandle"])("refuses the own account in %s", (name) => {
    const own = { ...OWN, ownAccounts: { ...OWN.ownAccounts, [name]: "FernStudio" } };

    expect(competitorProblems({ ...GLOBEX, xHandle: "fernstudio" }, [], own).x).toBe(
      "That's your own X account.",
    );
  });
});

describe("competitorLinks", () => {
  it("shows the addresses that are known, in short", () => {
    const page = "https://linkedin.com/company/m%C3%BCller-druck";

    expect(competitorLinks({ ...GLOBEX, linkedinUrl: page, xHandle: "globex" })).toEqual([
      {
        href: "https://globex.example",
        label: "Website",
        source: "web",
        text: "globex.example",
      },
      { href: page, label: "LinkedIn", source: "linkedin", text: "m\u00fcller-druck" },
      { href: "https://x.com/globex", label: "X", source: "x", text: "@globex" },
    ]);
    expect(competitorLinks({ ...EMPTY, name: "Hooli" })).toEqual([]);
  });

  it("shows a page as it is written when nothing of it can be read", () => {
    const linkedinUrl = "https://linkedin.com/company/%e2%80%8b";

    expect(competitorLinks({ ...EMPTY, linkedinUrl }).map(({ text }) => text)).toEqual([
      "%e2%80%8b",
    ]);
  });
});

describe("competitorKeys", () => {
  it("tells every row apart, and knows a company again once it has its pages", () => {
    const acme = { ...EMPTY, name: "Acme" };
    const before = [acme, { ...acme, domain: "acme.example" }, acme];
    const keys = competitorKeys(before);

    expect(new Set(keys).size).toBe(3);
    expect(
      competitorKeys(
        before.map((row, index) => ({
          ...row,
          linkedinUrl: `https://linkedin.com/company/acme-${String(index)}`,
          xHandle: `acme${String(index)}`,
        })),
      ),
    ).toEqual(keys);
  });
});

describe("isUnwatched", () => {
  const settled = { onboardingStep: null };
  const setup = { onboardingStep: "competitors" } as const;

  it("is true without a page and an account", () => {
    expect(isUnwatched(GLOBEX, settled)).toBe(true);
    expect(isUnwatched({ ...GLOBEX, xHandle: "globex" }, settled)).toBe(false);
    expect(isUnwatched(INITECH, settled)).toBe(false);
  });

  it("leaves out companies whose links are looked up by their website after onboarding", () => {
    expect(isUnwatched(GLOBEX, setup)).toBe(false);
    expect(isUnwatched(GLOBEX, null)).toBe(false);
    expect(isUnwatched({ ...EMPTY, name: "Hooli" }, setup)).toBe(true);
  });
});
