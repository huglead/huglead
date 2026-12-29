import { describe, expect, it } from "vitest";
import {
  isBrandOfCompany,
  ownDomainOf,
  sharesName,
} from "../../../../src/engine/enrichment/company-identity.js";

const PERISCOPE = { domain: "periscope.example", linkedinUrl: null, name: "Periscope" };
const TWITTER_PAGE = "https://www.linkedin.com/company/twitter";

describe("ownDomainOf", () => {
  it.each([
    ["oak-bakery.example", "Oak Bakery", "oak-bakery.example"],
    ["facebook.com", "Oak Bakery", null],
    ["facebook.com", null, null],
    ["facebook.com", "Facebook Ads Agency", null],
    ["facebook.com", "Facebook, Inc.", "facebook.com"],
    ["x.com", "X Corp.", "x.com"],
  ])("takes %s of %s as its own website: %s", (domain, name, own) => {
    expect(ownDomainOf({ domain, name })).toBe(own);
  });
});

describe("isBrandOfCompany", () => {
  it("drops the brand of a buyer that the website now leads to", () => {
    const buyer = { domain: "twitter.example", name: "Twitter" };

    expect(
      isBrandOfCompany(PERISCOPE, { ...buyer, socials: { linkedin: TWITTER_PAGE, x: null } }),
    ).toBe(false);
    expect(isBrandOfCompany(PERISCOPE, { ...buyer, domain: PERISCOPE.domain })).toBe(true);
  });

  it("knows a company by its LinkedIn page when its name and website are new", () => {
    const company = { ...PERISCOPE, linkedinUrl: "https://linkedin.com/company/twitter" };
    const brand = { domain: "x.example", name: "X", socials: { linkedin: TWITTER_PAGE, x: null } };

    expect(isBrandOfCompany(company, brand)).toBe(true);
    expect(isBrandOfCompany(PERISCOPE, brand)).toBe(false);
  });
});

describe("isBrandOfCompany, for an answer that names no website", () => {
  const brand = { domain: null, name: "Umlauf Betriebsgesellschaft", socials: null };

  it.each([
    { domain: "orbit.example", name: "Orbit", same: true },
    { domain: "pagebuilder.example", name: "Orbit", same: false },
  ])("takes it as being about $domain, which $name runs: $same", ({ domain, name, same }) => {
    expect(isBrandOfCompany({ domain, linkedinUrl: null, name }, brand)).toBe(same);
  });
});

describe("sharesName", () => {
  it.each([
    ["Orbit Labs", "Orbit GmbH", true],
    ["OakBakery", "Oak Bakery", true],
    ["Orbit Group", "Kestrel Group", false],
    ["Orbit AI", "Kestrel AI", false],
    ["Orbit Software", "Orbit Technologies", true],
    ["Open AI", "OpenAI", true],
    ["OpenAI", "Open AI, Inc.", true],
    ["Digital Ocean", "DigitalOcean LLC", true],
    ["Oak Bakery Group", "OakBakery", true],
    ["Orbit Health", "Orbit Medical", true],
    ["Orbit Health", "Nova Health", false],
    ["Health, Inc.", "Nova Health", false],
    ["Health, Inc.", "Health", true],
    ["General Orbit", "General Nova", false],
    ["Bank of Orbit", "Bank of Nova", false],
    ["Data", "Data AI", false],
    ["Open AI, Inc.", "Opening Ltd", false],
    ["Data AI", "data.ai", true],
    ["AI Labs", "Kestrel AI", false],
    ["Orbit", null, true],
  ])("compares %s and %s: %s", (left, right, same) => {
    expect(sharesName(left, right)).toBe(same);
    expect(sharesName(right, left)).toBe(same);
  });
});
