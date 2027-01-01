import { companyLegalForms } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { containsPhrase, textTerms } from "../../../../src/engine/fingerprint.js";
import { companyTerms, isSameCompanyName } from "../../../../src/engine/targeting/company-name.js";
import type { Employer } from "../../../../src/engine/targeting/employer.js";
import {
  isExcludedCompany,
  isExcludedEmployer,
  isExcludedHeadline,
  isExcludedWebsite,
  isSameExclusion,
} from "../../../../src/engine/targeting/exclusions.js";

const NAME_WORDS = ["Orbit", "Labs", "On", "The", "—", ".", "Größe", "日本"];
const LEGAL_FORMS = ["Inc.", "Co.,", "Ltd.", "GmbH & Co. KG", "S.A.", "A/S", "Pty Ltd", "llc"];

function textOf(words: readonly string[]) {
  return fc.array(fc.constantFrom(...words), { maxLength: 6 }).map((parts) => parts.join(" "));
}

const anyName = fc.oneof(
  textOf([...NAME_WORDS, ...LEGAL_FORMS]),
  textOf(companyLegalForms),
  fc.string({ unit: "binary" }),
);

describe("a company name without its legal form", () => {
  it.each([
    ["Orbit, Inc.", ["orbit"]],
    ["Orbit Labs Co., Ltd.", ["orbit", "labs"]],
    ["Orbit Oy Ab", ["orbit"]],
    ["Orbit GmbH & Co. KG", ["orbit"]],
    ["Orbit GMBH&CO.KG", ["orbit"]],
    ["Orbit Ｉｎｃ．", ["orbit"]],
    ["Orbit Corporation", ["orbit"]],
    ["Inc. Orbit", ["inc", "orbit"]],
    ["Orbit Inc Germany", ["orbit", "inc", "germany"]],
    ["orbit.co", ["orbit", "co"]],
    ["Inc.", ["inc"]],
    ["AB, Inc.", ["ab", "inc"]],
    ["Inc. — Inc.", ["inc", "inc"]],
    ["The Co.", ["the"]],
    ["Best App Ltd", ["best", "app"]],
    ["HP, Inc.", ["hp"]],
    ["non-profit corporation", ["non", "profit", "corporation"]],
    ["corporation a/s", ["corporation", "a", "s"]],
    ["", []],
  ])("reads %j as %j", (name, terms) => {
    expect(companyTerms(name)).toEqual(terms);
  });

  it("never shrinks to nothing or to a legal form alone", () => {
    fc.assert(
      fc.property(anyName, (name) => {
        const typed = textTerms(name);
        const phrase = companyTerms(name);
        const isShorter = phrase.length < typed.length;

        expect(typed.slice(0, phrase.length)).toEqual(phrase);
        expect(phrase.length > 0).toBe(typed.length > 0);
        expect(isShorter && companyLegalForms.includes(phrase.join(""))).toBe(false);
      }),
    );
  });

  it.each<[string, string, boolean]>([
    ["Orbit, Inc.", "Orbit", true],
    ["Orbit", "ORBIT LLC", true],
    ["Orbit Inc.", "Orbit GmbH & Co. KG", true],
    ["Orbit Labs", "Orbit", false],
    ["", "", false],
    ["—", "", false],
  ])("compares %j with %j", (left, right, isSame) => {
    expect(isSameCompanyName(left, right)).toBe(isSame);
  });
});

describe("an exclusion that is a company name", () => {
  it("excludes every company it excluded with the legal form", () => {
    fc.assert(
      fc.property(anyName, anyName, (name, exclusion) => {
        const wasExcluded = containsPhrase(textTerms(name), textTerms(exclusion));
        expect(!wasExcluded || isExcludedCompany(name, [exclusion])).toBe(true);
      }),
    );
  });

  it("answers as before for an exclusion without a legal form", () => {
    fc.assert(
      fc.property(anyName, textOf(NAME_WORDS), (name, exclusion) => {
        expect(companyTerms(exclusion)).toEqual(textTerms(exclusion));
        expect(isExcludedCompany(name, [exclusion])).toBe(
          containsPhrase(textTerms(name), textTerms(exclusion)),
        );
      }),
    );
  });

  it("does not exclude a company whose name only starts with the shortened name", () => {
    expect(isExcludedCompany("Big Data Labs", ["Big corp"])).toBe(false);
    expect(isExcludedCompany("Big Inc.", ["Big corp"])).toBe(true);
  });

  it("matches nothing without a name", () => {
    expect(isExcludedCompany(null, ["Orbit, Inc.", "Inc.", ""])).toBe(false);
    expect(isExcludedCompany("—", ["—", "Inc."])).toBe(false);
  });
});

describe("an exclusion that is a website address", () => {
  it.each([
    "orbit.example",
    "www.orbit.example",
    "https://orbit.example/",
    " HTTPS://ORBIT.EXAMPLE ",
  ])("matches the company website as %j", (exclusion) => {
    expect(isExcludedWebsite("orbit.example", ["agencies", exclusion])).toBe(true);
    expect(isExcludedWebsite("https://www.orbit.example/about", [exclusion])).toBe(true);
  });

  it.each([
    "orbit",
    "other.example",
    "example",
    ".example",
    "*.example",
    "o.bit.example",
    "orbit.example/about",
    "not orbit.example",
    "",
  ])("does not match it as %j", (exclusion) => {
    expect(isExcludedWebsite("orbit.example", [exclusion])).toBe(false);
  });

  it("matches nothing without a website", () => {
    expect(isExcludedWebsite(null, ["orbit.example"])).toBe(false);
    expect(isExcludedWebsite("", ["", "orbit.example"])).toBe(false);
  });
});

describe("a headline whose employer is called by its website", () => {
  it.each([
    "CTO at Orbit.example | Speaker",
    "Dad, CTO @ orbit.example",
    "CTO at Orbit.example (DE)",
  ])("is excluded by that website, as in %j", (headline) => {
    expect(isExcludedHeadline(headline, ["https://www.orbit.example/"])).toBe(true);
    expect(isExcludedHeadline(headline, ["https://labs.orbit.example/"])).toBe(false);
  });
});

describe("two spellings of an exclusion", () => {
  it.each([
    ["orbit labs", "Orbit  Labs"],
    ["orbit.example", "https://www.orbit.example/"],
    ["Node.js", "node js"],
  ])("are the same one: %j and %j", (left, right) => {
    expect(isSameExclusion(left, right)).toBe(true);
    expect(isSameExclusion(right, left)).toBe(true);
  });

  it.each([
    ["Orbit", "Orbit Labs"],
    ["orbit.example", "labs.orbit.example"],
    ["orbit.example", "Orbit"],
  ])("are not the same one: %j and %j", (left, right) => {
    expect(isSameExclusion(left, right)).toBe(false);
  });
});

describe("an employer that exclusions may name", () => {
  const UNKNOWN: Employer = {
    domain: null,
    guess: null,
    headline: null,
    linkedinUrl: null,
    name: null,
    profileUrl: "https://linkedin.com/in/robin",
    recordedName: null,
  };
  const ORBIT = { ...UNKNOWN, domain: "orbit.example", name: "Orbit Labs" };

  it.each([
    ["the name", ["orbit labs"]],
    ["a part of the name", ["Orbit"]],
    ["the website", ["https://orbit.example"]],
    ["the name with another legal form", ["Orbit Labs, Inc."]],
  ])("is excluded by %s", (_, exclusions) => {
    expect(isExcludedEmployer(ORBIT, exclusions)).toBe(true);
  });

  it.each<Partial<Employer>>([
    { name: "Orbit.example" },
    { name: "Orbit", recordedName: "Orbit.example" },
    { headline: "VP Sales at Orbit.example" },
  ])("is excluded by its website when it is called that, as in %j", (named) => {
    const employer = { ...UNKNOWN, ...named };

    expect(isExcludedEmployer(employer, ["https://www.orbit.example/"])).toBe(true);
    expect(isExcludedEmployer(employer, ["https://www.labs.orbit.example/"])).toBe(false);
  });

  it("is not excluded by what names another company or nothing", () => {
    const exclusions = [
      "Orb",
      "bit",
      "labs.example",
      "...",
      "(",
      "Orbit Labs Germany",
      "Orbit GmbH & Co. KG",
    ];

    expect(isExcludedEmployer(ORBIT, exclusions)).toBe(false);
  });

  it("is compared without the legal form of either", () => {
    const isExcluded = (name: string, exclusion: string) =>
      isExcludedEmployer({ ...ORBIT, name }, [exclusion]);

    expect(isExcluded("HP LLC", "HP, Inc.")).toBe(true);
    expect(isExcluded("Hewlett HP LLC", "HP, Inc.")).toBe(false);
    expect(isExcluded("Orbit Co", "Co., Ltd.")).toBe(false);
    expect(isExcluded("Orbit Inc.", "Inc.")).toBe(true);
    expect(isExcluded("Inc.", "Orbit, Inc.")).toBe(false);
  });

  it("is never excluded while nobody knows it, whatever company its name was guessed to be", () => {
    const guess = { domain: "orbit.example", linkedinUrl: null, name: "Orbit" };
    const headline = fc.constantFrom(null, "", "Dad. Coffee.", "Former CTO at Orbit");
    const named = fc.constantFrom("Orbit", "https://orbit.example");

    fc.assert(
      fc.property(headline, fc.array(fc.oneof(anyName, named)), (stated, exclusions) => {
        expect(isExcludedEmployer({ ...UNKNOWN, guess, headline: stated }, exclusions)).toBe(false);
      }),
    );
  });
});
