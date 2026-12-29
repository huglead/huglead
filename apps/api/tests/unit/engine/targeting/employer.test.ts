import type { CampaignProduct } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Employer,
  isCompetitorEmployee,
  isOwnEmployee,
} from "../../../../src/engine/targeting/employer.js";

type Competitor = CampaignProduct["competitors"][number];

const UNKNOWN: Employer = {
  domain: null,
  headline: null,
  linkedinUrl: null,
  name: null,
  profileUrl: "https://linkedin.com/in/robin",
};

const FRONT: Competitor = {
  name: "Front",
  domain: "front.example",
  linkedinUrl: "https://linkedin.com/company/front-app",
  logoUrl: null,
  xHandle: "FrontHQ",
};

function named(name: string, known: Partial<Competitor> = {}): Competitor {
  return { ...FRONT, domain: null, linkedinUrl: null, name, xHandle: null, ...known };
}

function worksFor(employer: Partial<Employer>, competitor: Competitor = FRONT): boolean {
  return isCompetitorEmployee({ ...UNKNOWN, ...employer }, [named("Heron"), competitor]);
}

describe("isOwnEmployee", () => {
  const product = {
    name: "Nova Desk",
    ownAccounts: {
      companyLinkedinUrl: "https://www.linkedin.com/company/nova-desk",
      companyXHandle: null,
      personalLinkedinUrl: null,
      personalXHandle: null,
      confirmed: [],
    },
    url: "https://www.novadesk.example/pricing",
  };
  const employed = (employer: Partial<Employer>) =>
    isOwnEmployee({ ...UNKNOWN, ...employer }, product);

  it("knows a colleague by the website, the LinkedIn page or the name of the employer", () => {
    expect(employed({ domain: "novadesk.example", name: "ND Holding" })).toBe(true);
    expect(employed({ domain: "careers.novadesk.example" })).toBe(true);
    expect(employed({ linkedinUrl: "https://linkedin.com/company/Nova-Desk/" })).toBe(true);
    expect(employed({ name: "Nova Desk Ltd" })).toBe(true);
  });

  it("takes nobody else for one, not even at a namesake with another website", () => {
    expect(employed({ domain: "novadesk-studio.example", name: "Nova Desk" })).toBe(false);
    expect(employed({ domain: "orbit.example", name: "Orbit" })).toBe(false);
    expect(employed({})).toBe(false);
  });
});

describe("isCompetitorEmployee", () => {
  it.each<[string, Partial<Employer>]>([
    ["the LinkedIn page", { linkedinUrl: "https://www.linkedin.com/company/Front-App/" }],
    ["the page, whatever the website", { ...FRONT, domain: "front.test", name: "Front Germany" }],
    ["the website", { domain: "front.example", name: "FrontApp" }],
    [
      "the website, whatever the page",
      { ...FRONT, linkedinUrl: "https://linkedin.com/company/fr" },
    ],
    ["a website under it", { domain: "careers.front.example", name: "Front Careers" }],
    ["the name", { name: "FRONT" }],
    ["the name with a legal form", { name: "Front, Inc." }],
    [
      "the name, with a page only known by its number",
      { linkedinUrl: "https://linkedin.com/company/123", name: "Front" },
    ],
    ["the headline", { headline: "VP Sales, Front" }],
    ["its website in the headline", { headline: "VP Sales at front.example" }],
    ["its website for a name", { name: "Front.example" }],
    ["its own X account", { profileUrl: "https://twitter.com/fronthq" }],
  ])("knows one by %s", (_, employer) => {
    expect(worksFor(employer)).toBe(true);
  });

  it("knows who works at the company whose product has its own website", () => {
    const product = named("Front Mail", { domain: "mail.front.example" });
    expect(worksFor({ domain: "front.example", name: "Heron" }, product)).toBe(true);
  });

  it.each([
    ["Orbit", "Orbit Inc"],
    ["Orbit GmbH & Co. KG", "orbit"],
    ["Orbit, LLC", "Orbit Ltd."],
    ["monday.com", "Monday.com"],
  ])("knows %s and %s for one name", (stated, stored) => {
    expect(worksFor({ name: stated }, named(stored))).toBe(true);
  });

  it.each<[string, Partial<Employer>]>([
    ["a namesake with another website", { domain: "front-dental.example", name: "Front" }],
    [
      "a namesake with another page",
      { linkedinUrl: "https://linkedin.com/company/front-dental", name: "Front" },
    ],
    ["another website for a name", { name: "front-dental.example" }],
    ["a longer name", { name: "Front Porch Coffee" }],
    ["the everyday word", { headline: "Sales Manager at the front of retail" }],
    ["a former job", { headline: "Former VP Sales at Front" }],
    ["an earlier job in an old headline", { headline: "VP Sales at Front", name: "Tern" }],
    ["a customer whose website it hosts", { domain: "tern.front.example", name: "Tern" }],
    ["somebody unknown", {}],
  ])("does not take %s for one", (_, employer) => {
    expect(worksFor(employer)).toBe(false);
  });

  it("goes by the name for a profile on a site that belongs to everybody", () => {
    const linktree = named("Linktree", { domain: "linktr.ee" });
    const github = named("GitHub", { domain: "github.com" });

    expect(worksFor({ domain: "linktr.ee", name: "Tern" }, linktree)).toBe(false);
    expect(worksFor({ domain: "linktr.ee", name: "Linktree" }, linktree)).toBe(true);
    expect(worksFor({ domain: "github.com", name: "GitHub" }, github)).toBe(true);
    expect(worksFor({ domain: "github.com", name: "Tern" }, github)).toBe(false);
  });

  const label = fc.stringMatching(/^[a-z]{3,12}$/);

  it("never goes by a name alone when the page or the website is another one", () => {
    fc.assert(
      fc.property(label, label, label, (name, own, other) => {
        fc.pre(own !== other);
        const known = named(name, {
          domain: `${own}.example`,
          linkedinUrl: `https://linkedin.com/company/${own}`,
        });
        const headline = `CEO at ${name}`;

        expect(worksFor({ domain: `${other}.example`, headline, name }, known)).toBe(false);
        expect(
          worksFor({ headline, linkedinUrl: `https://linkedin.com/company/${other}`, name }, known),
        ).toBe(false);
      }),
    );
  });
});
