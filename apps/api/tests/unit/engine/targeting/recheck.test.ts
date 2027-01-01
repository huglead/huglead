import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { judgedFactsOf, type JudgedLead } from "../../../../src/engine/enrichment/company.js";
import { isExcluded, isExcludedEmployer } from "../../../../src/engine/targeting/exclusions.js";
import { newsFor, unnamedExclusionsOf } from "../../../../src/engine/targeting/recheck.js";

type Statement = (company: string) => Partial<JudgedLead>;

const COMPANIES = ["Orbit Labs", "Tern", "Nova Group"] as const;
const NOBODY: JudgedLead = {
  contactFromSite: null,
  contactPerson: null,
  namedCompanyId: null,
  person: null,
  personKey: "https://linkedin.com/in/robin",
  topSignal: null,
};
const POST: NonNullable<JudgedLead["topSignal"]> = {
  authorHeadline: null,
  companyDomain: null,
  companyName: null,
  kind: "asking",
  parentUrl: null,
  postedAt: new Date(),
};
const PERSON: NonNullable<JudgedLead["person"]> = {
  company: null,
  companyId: null,
  enrichedAt: new Date(),
  foundCompanyId: null,
  headline: null,
  location: null,
  redditJoinedAt: null,
  redditKarma: null,
  redditKarmaReadAt: null,
  redditSuspended: null,
  role: null,
};

const posts: readonly Statement[] = [
  (companyName) => ({ topSignal: { ...POST, companyName } }),
  (company) => ({ topSignal: { ...POST, authorHeadline: `VP Sales at ${company}` } }),
  (company) => ({
    topSignal: { ...POST, authorHeadline: `Head of Sales @ ${company} Germany | Dad` },
  }),
];
const lookups: readonly Statement[] = [
  (company) => ({ person: { ...PERSON, company } }),
  (company) => ({ person: { ...PERSON, headline: `VP Sales at ${company}, Speaker` } }),
  (company) => ({ person: { ...PERSON, role: `VP Sales at ${company}` } }),
  (company) => ({
    contactFromSite: "robin.example",
    contactPerson: { headline: `CTO at ${company}`, role: null },
  }),
];
const anyCompany = fc.constantFrom(...COMPANIES);
const anyStatement = fc.constantFrom(...posts, ...lookups);

describe("the exclusions that the facts about a lead do not name", () => {
  it("are all but the companies it works for, however that is said, and every word", () => {
    fc.assert(
      fc.property(anyCompany, anyStatement, (company, state) => {
        const exclusions = ["sales", "cto", ...COMPANIES];
        const unnamed = unnamedExclusionsOf(
          { ...NOBODY, ...state(company) },
          undefined,
          exclusions,
        );

        expect(unnamed).toEqual(exclusions.filter((exclusion) => exclusion !== company));
      }),
    );
  });

  it("hide a lead later that turns out to work at one of them, and no other lead", () => {
    const anyBefore = fc.record({ company: anyCompany, state: anyStatement });
    const anyAfter = fc.record({ company: anyCompany, state: fc.constantFrom(...lookups) });

    fc.assert(
      fc.property(anyBefore, anyAfter, (before, after) => {
        const lead = { ...NOBODY, ...before.state(before.company) };
        const read = { ...NOBODY, ...after.state(after.company) };
        const news = unnamedExclusionsOf(lead, undefined, [after.company]);

        expect(isExcluded(judgedFactsOf(read, undefined), news)).toBe(
          before.company !== after.company,
        );
      }),
    );
  });

  it("hide nobody, words included, when a later lookup of another lead repeats the facts", () => {
    const exclusions = ["sales", "cto", "speaker", ...COMPANIES];

    fc.assert(
      fc.property(anyCompany, anyStatement, anyCompany, anyStatement, (...facts) => {
        const [company, state, other, stateOther] = facts;
        const lead = { ...NOBODY, ...state(company), ...stateOther(other) };
        const { news, words } = newsFor(lead, undefined, exclusions);
        const judged = judgedFactsOf(lead, undefined);
        const elsewhere = COMPANIES.filter((name) => ![company, other].includes(name));

        expect(isExcluded(judged, news)).toBe(false);
        expect(isExcludedEmployer(judged.employer, words)).toBe(false);
        expect(news).toEqual(expect.arrayContaining(elsewhere));
      }),
    );
  });

  it("count as a word when the post or the profile only mentions them", () => {
    const exclusions = ["Orbit Labs", "recruiter", "Tern", "Nova Group"];
    const headline = "Tech recruiter at Tern, ex-Orbit Labs";
    const expected = { news: ["Nova Group"], words: ["Orbit Labs", "recruiter"] };

    for (const facts of [
      { topSignal: { ...POST, authorHeadline: headline } },
      { person: { ...PERSON, headline } },
    ]) {
      expect(newsFor({ ...NOBODY, ...facts }, undefined, exclusions)).toEqual(expected);
    }
  });
});
