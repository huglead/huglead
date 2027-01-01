import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  claims,
  isBareName,
  isMakerOf,
  isTitledAfter,
  isWholeName,
  siteNameOf,
} from "../../../../src/engine/enrichment/proof.js";
import { cpuTimeMs } from "../../../helpers/cpu-time.js";

describe("siteNameOf", () => {
  it.each([
    ["get-paid.example", "getpaid"],
    ["www.acme.co.uk", "acme"],
    ["acme.vercel.app", "acme"],
    ["shop.acme.example", null],
    ["jane-doe.substack.com", null],
    ["jane-doe.beehiiv.com", null],
    ["jane-doe.gumroad.com", null],
    ["jane-doe.hashnode.dev", null],
    ["jane-doe.ghost.io", null],
  ])("names the company of %s: %s", (domain, name) => {
    expect(siteNameOf(domain)).toBe(name);
  });
});

describe("isWholeName", () => {
  const JANE = { handle: "jane_1990", name: { first: "Jane", last: "Tran" } };
  const letters = fc.string({
    minLength: 1,
    unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz"),
  });

  it("never takes a name that goes on for theirs", () => {
    const known = fc.constantFrom("jane", "tran", "janetran", "tranjane", "jtran", "jane1990");

    fc.assert(
      fc.property(known, letters, (name, more) => {
        expect(isWholeName(`${name}${more}`, JANE)).toBe(`${name}${more}` === "janetran");
      }),
    );
  });
});

it("knows nobody by nothing", () => {
  const nobody = { handle: null, name: { first: null, last: null } };
  expect([isWholeName("", nobody), isBareName("", nobody)]).toEqual([false, false]);
});

describe("claims", () => {
  it.each(["Orbit", "orbit", "Get Paid", "Orbit GmbH"])("reads %s in other letters", (company) => {
    const text = company === "Get Paid" ? "Making GET PAID since 2020" : "CEO of Orbit Inc. (YC)";
    expect(claims(text, [company])).toBe(true);
  });

  it.each(["acme.example", "https://www.acme.example/about"])("reads the site %s", (link) => {
    expect(claims(`Building ${link} from Lisbon`, ["Acme"])).toBe(true);
  });

  it.each([
    ["a company without a name", "Founder of Acme", ["&"]],
    ["no text", null, ["Acme"]],
    ["only a claim", "Founder of", ["Acme"]],
    ["a job that ended", "Formerly CTO of Acme", ["Acme"]],
    ["two companies in one name", "At Johnson & Johnson", ["Johnson"]],
    ["another account", "Follow @acme", ["Acme"]],
    ["another site", "Building nova.example", ["Acme"]],
    ["an address that is none", "Building xn--\u00FC.example", ["Acme"]],
  ])("claims nothing for %s", (_case, text, companies) => {
    expect(claims(text, companies)).toBe(false);
  });
});

describe("isTitledAfter", () => {
  it.each([
    ["Orbit", true],
    ["Orbit, Inc. | Invoices that get paid", true],
    ["Invoices \u2013 Orbit", true],
    ["Orbit: invoices that get paid", true],
    ["Founder - Orbit (YC S24)", true],
    ["Cash (Orbit)", false],
    ["Orbit and Nova compared", false],
    ["Satellites in orbit", false],
    [null, false],
  ])("knows whose title %j is", (title, isTheirs) => {
    expect(isTitledAfter(title, ["Orbit"])).toBe(isTheirs);
  });
});

describe("isMakerOf", () => {
  it.each([
    "Founder of Orbit",
    "Co-founder & CEO at Orbit",
    "Proud maker of Orbit",
    "Late payers. Building Orbit",
    "I'm the owner of Orbit",
    "Engineer | Founder, Orbit",
  ])("knows who calls it their own: %s", (bio) => {
    expect(isMakerOf(bio, ["Orbit"])).toBe(true);
  });

  it.each([
    "Software Engineer at Orbit",
    "Account Executive at Orbit",
    "CTO at Orbit",
    "@Orbit",
    "Founder, engineer at Orbit",
    "Founder and engineer at Orbit",
    "Founder working at Orbit",
    "Not the founder of Orbit",
    "I love the maker of Orbit",
    "Ex founder of Orbit",
    "Founder of Orbit Ads",
    "Building on Orbit",
    "Running Orbit campaigns",
    "Working on Orbit",
    null,
  ])("knows who doesn't: %s", (bio) => {
    expect(isMakerOf(bio, ["Orbit"])).toBe(false);
  });
});

it("judges a text in a moment, whatever it repeats", () => {
  const pieces = [
    ...Array.from(" a-.@|,(_"),
    ...[
      "a.",
      "a-a.",
      "at ",
      "at A",
      "@Nova ",
      "@a_",
      "founder, ",
      "Inc ",
      "experience:",
      "https://a.co/",
    ],
  ];

  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...pieces), { maxLength: 3, minLength: 1 }),
      (repeated) => {
        const text = `Orbit${repeated.join("").repeat(10_000)}Nova`;
        const startedAt = cpuTimeMs();
        claims(text, ["Acme"]);
        isTitledAfter(text, ["Acme"]);
        expect(cpuTimeMs() - startedAt).toBeLessThan(1_000);
      },
    ),
    { examples: pieces.map((piece): [string[]] => [[piece]]), numRuns: 40 },
  );
}, 60_000);
