import { productLimits } from "@huglead/shared/constants";
import type { CompanyDetailsDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkedCompetitor,
  competitorDraft,
  firstProblem,
  pickProblems,
  shownFields,
  withPicked,
  withSortedAddress,
  withTyped,
  type CompetitorContext,
  type CompetitorDraft,
} from "../../src/lib/competitor-draft";
import {
  NO_COMPETITOR,
  NO_PROBLEMS,
  type Competitor,
  type CompetitorField,
} from "../../src/lib/competitors";

const ALONE: CompetitorContext = { others: [], own: null };
const NEW = competitorDraft(null);
const PICKED = { linkedinUrl: "https://linkedin.com/company/globex", name: "Globex" };
const DETAILS: CompanyDetailsDto = {
  domain: "globex.example",
  linkedinUrl: "https://linkedin.com/company/globex",
  logoUrl: "https://media.brand.dev/globex.png",
  xHandle: "globexhq",
};
const NOTHING: CompanyDetailsDto = {
  domain: null,
  linkedinUrl: null,
  logoUrl: null,
  xHandle: null,
};
const GLOBEX: Competitor = { ...DETAILS, name: "Globex" };

function typing(draft: CompetitorDraft, typed: Partial<Record<CompetitorField, string>>) {
  return { ...draft, typed: { ...draft.typed, ...typed } };
}

describe("a picked company", () => {
  it("is filled in with what the lookup found", () => {
    const draft = withPicked(withTyped(NEW, "name", "glo"), PICKED);

    expect(shownFields(draft, null)).toEqual({
      linkedin: "linkedin.com/company/globex",
      name: "Globex",
      website: "",
      x: "",
    });
    expect(shownFields(draft, DETAILS)).toMatchObject({
      website: "globex.example",
      x: "@globexhq",
    });
    expect(checkedCompetitor(draft, DETAILS, ALONE)).toEqual({
      competitor: GLOBEX,
      problems: null,
    });
  });

  it("keeps what was typed before and after it was picked, and has no logo of another site", () => {
    const picked = withPicked(typing(NEW, { website: "globex.test", x: "@glo" }), PICKED);
    expect(shownFields(picked, DETAILS)).toMatchObject({ website: "globex.test", x: "@glo" });
    const draft = withTyped(picked, "x", "@globex");

    expect(checkedCompetitor(draft, DETAILS, ALONE).competitor).toEqual({
      ...GLOBEX,
      domain: "globex.test",
      logoUrl: null,
      xHandle: "globex",
    });
  });

  it("stays without an account that was emptied after the answer", () => {
    const draft = withTyped(withPicked(NEW, PICKED), "x", "");

    expect(checkedCompetitor(draft, DETAILS, ALONE).competitor).toEqual({
      ...GLOBEX,
      xHandle: null,
    });
  });

  it("fills what was emptied before it was picked", () => {
    const stored = { ...GLOBEX, domain: "old.example", xHandle: "old" };
    const draft = withPicked(typing(competitorDraft(stored), { website: " ", x: "" }), PICKED);

    expect(shownFields(draft, NOTHING)).toMatchObject({ website: "", x: "" });
    expect(checkedCompetitor(draft, DETAILS, ALONE).competitor).toEqual(GLOBEX);
  });

  it("replaces a stored one, and keeps the logo only of the same page", () => {
    const other = { linkedinUrl: "https://linkedin.com/company/hooli", name: "Hooli" };
    const draft = competitorDraft(GLOBEX);

    expect(checkedCompetitor(withPicked(draft, PICKED), NOTHING, ALONE).competitor).toEqual(GLOBEX);
    expect(checkedCompetitor(withPicked(draft, other), NOTHING, ALONE).competitor).toEqual({
      ...GLOBEX,
      ...other,
      logoUrl: null,
    });
  });
});

describe("a stored company", () => {
  it("is saved as it was when nothing is typed", () => {
    expect(checkedCompetitor(competitorDraft(GLOBEX), null, ALONE)).toEqual({
      competitor: GLOBEX,
      problems: null,
    });
  });

  it("loses only the accounts whose fields were emptied", () => {
    const draft = typing(competitorDraft(GLOBEX), { linkedin: "", x: " " });

    expect(checkedCompetitor(draft, null, ALONE).competitor).toMatchObject({
      domain: "globex.example",
      linkedinUrl: null,
      xHandle: null,
    });
  });
});

describe("withSortedAddress", () => {
  it.each([
    ["https://www.globex.example/about", { name: "globex.example", website: "globex.example" }],
    [
      "linkedin.com/company/Vandelay-Imports/",
      { linkedin: "linkedin.com/company/vandelay-imports", name: "vandelay imports" },
    ],
  ])("moves %s to its own field", (name, typed) => {
    expect(withSortedAddress(withTyped(NEW, "name", name)).typed).toEqual(typed);
  });

  it.each(["Acme, Inc.", "", "linkedin.com/in/jane-doe"])("leaves %j where it is", (name) => {
    const draft = withTyped(NEW, "name", name);

    expect(withSortedAddress(draft)).toBe(draft);
  });
});

describe("checkedCompetitor", () => {
  it.each<[Partial<Record<CompetitorField, string>>, CompetitorField, string]>([
    [{}, "name", "Enter the company's name"],
    [{ name: "x.com/globex" }, "name", "Use the company's own website"],
    [{ name: "Acme", website: "acme" }, "website", "Use a website, such as acme.com"],
    [{ linkedin: "linkedin.com/in/jane", name: "Acme" }, "linkedin", "Use a company page"],
    [
      { linkedin: `linkedin.com/company/${"a".repeat(300)}`, name: "Acme" },
      "linkedin",
      "Use a company page",
    ],
    [{ name: "Acme", x: "acme.example/about" }, "x", "Use a handle, such as @acme"],
    [{ name: "globex ltd" }, "name", 'You already have "Globex".'],
    [{ name: "Acme", website: "globex.example" }, "website", 'You already have "Globex".'],
    [{ name: "Acme", x: "@GlobexHQ" }, "x", 'That\'s the X account of "Globex".'],
  ])("refuses %j at %s", (typed, field, text) => {
    const { problems } = checkedCompetitor(typing(NEW, typed), null, {
      others: [GLOBEX],
      own: null,
    });

    expect(problems?.[field]).toContain(text);
    expect(firstProblem(problems ?? NO_PROBLEMS)).toBe(field);
  });

  it("names the limit when the list filled up elsewhere", () => {
    const others = Array.from({ length: productLimits.competitors.MAX_ITEMS }, (_item, index) => ({
      ...NO_COMPETITOR,
      name: `Rival ${String(index)}`,
    }));

    expect(
      checkedCompetitor(typing(NEW, { name: "Acme" }), null, { others, own: null }).problems,
    ).toMatchObject({ name: "6 is the most you can add. Remove one to add another." });
  });

  it("lets through only what can be saved as it is", () => {
    const text = fc.oneof(
      fc.string({ unit: "binary" }),
      fc.webUrl(),
      fc.constantFrom("", "@globex", "globex.example", "linkedin.com/company/globex"),
    );
    const typed = fc.record(
      { linkedin: text, name: text, website: text, x: text },
      { requiredKeys: [] },
    );

    fc.assert(
      fc.property(typed, fc.constantFrom(null, GLOBEX), (fields, stored) => {
        const draft = typing(competitorDraft(stored), fields);
        const { competitor, problems } = checkedCompetitor(draft, null, ALONE);
        const competitors = problems === null ? [competitor] : [];

        expect(UpdateProductBodySchema.safeParse({ competitors }).data).toEqual({ competitors });
      }),
    );
  });
});

describe("pickProblems", () => {
  it("finds a repeat by its page or its name, and nothing else", () => {
    const others = [GLOBEX, { ...NO_COMPETITOR, name: "Hooli" }];
    const page = "https://linkedin.com/company/hooli";

    expect(pickProblems(PICKED, { others, own: null })).toEqual({
      ...NO_PROBLEMS,
      linkedin: 'You already have "Globex".',
    });
    expect(pickProblems({ linkedinUrl: page, name: "Hooli" }, { others, own: null })).toEqual({
      ...NO_PROBLEMS,
      name: 'You already have "Hooli".',
    });
    expect(pickProblems({ linkedinUrl: page, name: "Acme" }, { others, own: null })).toBeNull();
  });
});
