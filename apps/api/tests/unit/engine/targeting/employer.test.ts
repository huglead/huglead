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
  guess: null,
  headline: null,
  linkedinUrl: null,
  name: null,
  profileUrl: "https://linkedin.com/in/robin",
  recordedName: null,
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
    ["the headline", { headline: "VP Sales at Front" }],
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
    ["Open AI, Inc.", "OpenAI"],
    ["DigitalOcean", "Digital Ocean LLC"],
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

  it("lets a company known by its name alone speak for somebody, never against them", () => {
    fc.assert(
      fc.property(label, label, label, label, (name, rival, own, other) => {
        fc.pre(own !== other && name !== rival);
        const pageOf = (slug: string) => `https://linkedin.com/company/${slug}`;
        const at = (slug: string) => ({
          guess: { domain: null, linkedinUrl: pageOf(slug), name },
          name,
        });

        expect(worksFor(at(own), named(rival, { linkedinUrl: pageOf(own) }))).toBe(false);
        expect(worksFor(at(own), named(name, { linkedinUrl: pageOf(own) }))).toBe(true);
        expect(worksFor(at(other), named(name, { linkedinUrl: pageOf(own) }))).toBe(false);
      }),
    );
  });
});

describe("isCompetitorEmployee, by a headline alone", () => {
  it.each([
    ["VP Sales at Orbit", "Orbit"],
    ["vp sales at orbit", "Orbit"],
    ["CTO @ Orbit", "Orbit"],
    ["VP Sales @Orbit", "Orbit"],
    ["Sales at Orbit", "Orbit"],
    ["Head of Sales & Marketing at Orbit", "Orbit"],
    ["VP of Sales at Orbit Inc.", "Orbit"],
    ["VP Sales at ORBIT LLC", "Orbit, Inc."],
    ["Account Executive at Open AI, Inc.", "OpenAI"],
    ["Product at Remote", "Remote"],
    ["Founder of Orbit", "Orbit"],
    ["Co-Founder & CEO of Orbit", "Orbit"],
    ["VP Sales at Orbit AI", "Orbit AI"],
    ["VP Sales at Orbit-AI", "Orbit AI"],
    ["VP Sales at orbit.example", "orbit.example"],
    ["VP Sales at Orbit AI Co., Ltd.", "Orbit AI"],
    ["Marketing at 株式会社オービット", "株式会社オービット"],
  ])("rules out one simple job: %j at %s", (headline, name) => {
    expect(worksFor({ headline }, named(name))).toBe(true);
  });

  it.each([
    ["VP Sales at Orbit | At Nova now", "Orbit"],
    ["VP Sales at Orbit | Open to opportunities", "Orbit"],
    ...[
      "|",
      ",",
      "·",
      "•",
      "/",
      ":",
      ";",
      "-",
      "–",
      "—",
      "→",
      "+",
      "&",
      ".",
      "!",
      "(",
      "  ",
      "🚀",
    ].map((separator): [string, string] => [`VP Sales at Orbit ${separator} AI`, "Orbit AI"]),
    ["VP Sales at Orbit, AI Inc.", "Orbit AI"],
    ["VP Sales at Orbit. AI", "Orbit AI"],
    ["VP Sales at Orbit/AI", "Orbit AI"],
    ["Founder of Orbit | AI", "Orbit AI"],
    ["Ehemaliger Sales Manager at Orbit", "Orbit"],
    ["VP Sales at Orbit | New: CTO at Nova", "Orbit"],
    ["VP Sales, CTO at Orbit", "Orbit"],
    ["Sales - VP at Orbit", "Orbit"],
    ["VP Sales at orbit.example | At Nova now", "orbit.example"],
    ["Engineer at heart", "Heart"],
    ["VP Sales @Orbit | Runner", "Orbit"],
    ["VP Sales at Orbit - helping brands grow", "Orbit"],
    ["VP Sales at Orbit helping brands grow", "Orbit"],
    ["VP Sales at orbit.example helping brands grow", "orbit.example"],
    ["VP Sales, Orbit", "Orbit"],
    ["VP Sales, orbit.example", "orbit.example"],
    ["VP, Sales, Orbit, Inc.", "Orbit"],
    ["Ex-Nova | Head of Growth, Orbit", "Orbit"],
    ["Founder of Nova | CTO of Orbit", "Orbit"],
    ["CTO at Nova, CEO of Orbit", "Orbit"],
    ["CTO at Orbit, past VP Sales at Nova", "Orbit"],
    ["Founder of Orbit, past CTO at Nova", "Orbit"],
    ["CTO at Orbit (ex-Nova)", "Orbit"],
    ["CTO at Orbit - ex-Nova", "Orbit"],
    ["CTO at Orbit formerly VP Sales at Nova", "Orbit"],
    ["CTO at Orbit. Previously, VP Sales at Nova", "Orbit"],
    ["CTO, Orbit, formerly VP Sales, Nova", "Orbit"],
    ["VP Sales (ex-Nova), Orbit", "Orbit"],
    ["VP Sales (ex-Nova) at Orbit", "Orbit"],
    ["Was VP Sales at Nova, now CTO at Orbit", "Orbit"],
    ["Former VP Sales at Nova now CTO at Orbit", "Orbit"],
    ["Previous: Nova, VP Sales at Heron. Current: CTO at Orbit", "Orbit"],
    ["Previous: VP Sales at Nova | CTO at Orbit", "Orbit"],
    ["VP Sales at Nova until 2023, CTO at Orbit", "Orbit"],
    ["VP Sales at Nova (past), CTO at Orbit", "Orbit"],
    ["Retired athlete, CTO at Orbit", "Orbit"],
    ["Retired | Now advisor and partner at Orbit", "Orbit"],
    ["Known for growth, CTO at Orbit", "Orbit"],
    ["CEO of Orbit | We are hiring now", "Orbit"],
    ["CEO of Orbit | Now hiring!", "Orbit"],
    ["CEO @ Orbit - we're hiring!", "Orbit"],
    ["CEO of Orbit, former VP Sales at Heron (2015-2019)", "Orbit"],
    ["VP Sales at Orbit, former CTO at Heron, 2015-2019", "Orbit"],
    ["Founder at Nova | VP Sales at Orbit", "Orbit"],
    ["Founder at Nova, VP Sales at Orbit previously", "Nova"],
    ["VP Sales at Orbit | Now CTO at Nova", "Nova"],
    ["VP Sales at Orbit now at Nova", "Nova"],
    ["Currently CEO of Orbit", "Orbit"],
    ["CTO at Orbit now", "Orbit"],
    ["Regulatory Affairs Specialist at Orbit", "Orbit"],
    ["VP Sales EMEA at Orbit, Berlin", "Orbit"],
    ["VP Sales at Orbit (B2B SaaS, part-time)", "Orbit"],
    ["VP Sales at Orbit, helping teams close more | Built three companies", "Orbit"],
    ["Former VP Sales, Orbit", "Orbit"],
    ["Ex-VP Sales at Orbit", "Orbit"],
    ["VP Sales, previously at Orbit", "Orbit"],
    ["VP Sales, formerly Orbit", "Orbit"],
    ["VP Sales at Orbit Dental", "Orbit"],
    ["VP Sales, Orbit Dental", "Orbit"],
    ["Meet me at Orbit", "Orbit"],
    ["Runner, Orbit", "Orbit"],
    ["Product Designer, Nova, Orbit", "Orbit"],
    ["Building sales teams at scale", "Scale"],
    ["Growing Sales at Scale", "Scale"],
    ["Product Manager, Remote", "Remote"],
    ["VP Sales, Growth", "Growth"],
    ["Sales Manager, front of house", "Front of House"],
    ["Founder at Nova, past CTO at Orbit", "Orbit"],
    ["Founder at Nova and past interim CTO at Orbit", "Orbit"],
    ["Previous: CTO at Orbit", "Orbit"],
    ["Founder at Nova | Previous roles: VP Sales at Heron, CTO at Orbit", "Orbit"],
    ["Prev. CTO at Orbit", "Orbit"],
    ["Founder at Nova. Previously, CTO at Orbit", "Orbit"],
    ["Past - CTO at Orbit", "Orbit"],
    ["Was CTO at Orbit", "Orbit"],
    ["Was CTO of Orbit", "Orbit"],
    ["Founder at Nova, was CTO, Orbit", "Orbit"],
    ["Retired CTO at Orbit", "Orbit"],
    ["Retired CTO, Orbit", "Orbit"],
    ["CTO at Orbit (retired)", "Orbit"],
    ["CTO at Orbit | Now retired", "Orbit"],
    ["Retired | CTO at Orbit", "Orbit"],
    ["CTO at Orbit until 2023", "Orbit"],
    ["CTO at Orbit (until 2023)", "Orbit"],
    ["CTO at Orbit, until 2023", "Orbit"],
    ["CTO, Orbit until 2023", "Orbit"],
    ["CTO, Orbit, until 2023", "Orbit"],
    ["Until recently CTO at Orbit", "Orbit"],
    ["CTO at Orbit (former)", "Orbit"],
    ["Former CTO / Founder at Orbit", "Orbit"],
    ["Former CTO (and co-founder) at Orbit", "Orbit"],
    ["Founder of Orbit until 2023", "Orbit"],
    ["Head of Growth", "Growth"],
    ["Product Owner of Checkout", "Checkout"],
    ["CTO at Orbit, on leave until May", "Orbit"],
    ["Helping teams get past quota as VP Sales at Orbit", "Orbit"],
    ["Founder at Nova, VP Sales at Orbit previously", "Orbit"],
    ["VP Sales at Orbit - former", "Orbit"],
    ["VP Sales at Orbit | former", "Orbit"],
    ["VP Sales at Orbit, previously, CTO at Nova", "Orbit"],
    ["Founder at Nova | VP Sales at Orbit (2019-2022)", "Orbit"],
    ["VP Sales at Orbit, 2019 to 2022", "Orbit"],
    ["VP Sales at Orbit | 2019-2022 | Founder at Nova", "Orbit"],
    ["2019-2022, VP Sales at Orbit", "Orbit"],
    ["VP Sales at Orbit for 5 years", "Orbit"],
    ["VP Sales at Orbit | Now CTO at Nova", "Orbit"],
    ["VP Sales, Orbit | Now CTO at Nova", "Orbit"],
    ["VP Sales at Orbit now at Nova", "Orbit"],
    ["VP Sales at Orbit \u2192 CTO at Nova", "Orbit"],
    ["VP Sales at Orbit -> Nova", "Orbit"],
    ["Founder at Nova | Scaled sales at Orbit", "Orbit"],
    ["Built the sales team at Orbit", "Orbit"],
    ["Career highlights: VP Sales at Orbit", "Orbit"],
    ["VP Sales at Orbit. Left to build Nova", "Orbit"],
    ["VP Sales at Orbit | Left to start Nova", "Orbit"],
    ["VP Sales at Orbit | Open to work", "Orbit"],
    ["VP Sales at Orbit | Starting a new role at Nova", "Orbit"],
    ["VP Sales at Orbit | In transition", "Orbit"],
    ["VP Sales at Orbit | Today CTO at Nova", "Orbit"],
    ["Future CTO at Orbit", "Orbit"],
    ["VP Sales at Orbit and advisor at Nova", "Orbit"],
    ["VP Sales at Orbit, looking for my next role", "Orbit"],
    ["VP Sales at Orbit alumni network", "Orbit"],
    ["VP Sales at Orbit back in the day", "Orbit"],
    ["Product fan at Orbit", "Orbit"],
    ["CEO of Orbit (acquired)", "Orbit"],
    ["CEO of Orbit, was acquired by Nova", "Orbit"],
    ["CEO of Orbit, stayed until 2023", "Orbit"],
  ])("leaves the rest to the grader and the lookup: %j and %s", (headline, name) => {
    expect(worksFor({ headline }, named(name))).toBe(false);
  });
});
