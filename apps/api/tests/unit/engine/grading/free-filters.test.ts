import type { SignalKind } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type FilterableSignal,
  type FilterProfile,
  findFilterReason,
} from "../../../../src/engine/grading/free-filters.js";
import { isExcludedPerson } from "../../../../src/engine/targeting/exclusions.js";
import { NO_TARGETS } from "../../../helpers/targets.js";

const POSTED_AFTER = new Date("2026-12-10T12:00:00.000Z");

const signal: FilterableSignal = {
  authorHeadline: null,
  authorMemberUrl: null,
  authorName: null,
  authorProfileUrl: null,
  companyDomain: null,
  companyName: null,
  externalId: "post:1",
  kind: "asking",
  parentUrl: null,
  postedAt: POSTED_AFTER,
  source: "reddit",
  text: "Which tracker starts fast on an old laptop",
};

const product: FilterProfile = {
  name: "Nova Desk",
  url: "https://www.novadesk.example/pricing",
  competitors: [
    { name: "Rival", domain: "rival", linkedinUrl: null, xHandle: null, logoUrl: null },
    { name: "Heron", domain: null, linkedinUrl: null, xHandle: null, logoUrl: null },
    {
      name: "Orbit",
      domain: "https://www.orbit.example",
      linkedinUrl: "https://www.linkedin.com/company/Orbit/",
      xHandle: "orbit_hq",
      logoUrl: null,
    },
  ],
  exclusions: ["art", "Job Board", "!"],
  ownPeople: {
    companyNames: ["Nova Desk", "nova_desk"],
    peopleNames: new Set(["ash example"]),
    profileUrls: new Set(["https://linkedin.com/in/ACoAAExampleAsh", "https://x.com/nova_desk"]),
  },
  ...NO_TARGETS,
};

function reasonFor(
  data: Partial<FilterableSignal>,
  profile: Partial<FilterProfile> = {},
  gradedKind?: SignalKind,
) {
  return findFilterReason(
    { ...signal, ...data },
    { ...product, ...profile },
    POSTED_AFTER,
    gradedKind,
  );
}

describe("findFilterReason", () => {
  it("keeps a signal of exactly the oldest age and filters an older one first of all", () => {
    expect(reasonFor({})).toBeNull();
    expect(
      reasonFor({ postedAt: new Date(POSTED_AFTER.getTime() - 1), companyName: "Nova Desk" }),
    ).toBe("too_old");
  });

  it.each<Partial<FilterableSignal>>([
    { companyDomain: "novadesk.example" },
    { companyDomain: "https://careers.NovaDesk.example/jobs" },
    { companyName: "NOVA desk" },
    { authorHeadline: "Head of Sales at Nova Desk" },
  ])("filters the product's own company: %j", (data) => {
    expect(reasonFor(data)).toBe("own_company");
  });

  it.each<Partial<FilterableSignal>>([
    { authorProfileUrl: "https://twitter.com/Nova_Desk" },
    { authorMemberUrl: "https://linkedin.com/in/ACoAAExampleAsh" },
    { kind: "engaging", authorName: "Ash  Example" },
    { kind: "engaging_own", authorName: "ASH EXAMPLE" },
    { kind: "engaging_own", companyName: "Nova Desk, Inc." },
    { kind: "engaging_own", authorHeadline: "Co-founder of Nova Desk" },
    { kind: "engaging_own", authorHeadline: "Support @nova_desk" },
    { kind: "engaging_own", authorHeadline: "Head of Sales at NovaDesk" },
  ])("filters the founder, the members and the colleagues: %j", (data) => {
    expect(reasonFor(data)).toBe("own_company");
  });

  it.each<Partial<FilterableSignal>>([
    { kind: "asking", authorName: "Ash Example" },
    { kind: "engaging_own", authorName: "Ash" },
    { kind: "engaging_own", companyName: "Nova" },
    { kind: "engaging_own", authorHeadline: "Formerly at Nova Desk" },
    { kind: "engaging_own", authorHeadline: "Using Nova Desk every day" },
    { kind: "engaging", authorHeadline: "Building Nova Desk" },
    { kind: "engaging_own", authorHeadline: "CEO at Tern | VP Sales at Nova Desk (2019-2022)" },
    { kind: "engaging_own", authorHeadline: "VP Sales at Nova Desk | At Tern now" },
    { kind: "engaging_own", authorHeadline: "making notes stick @nova_desk" },
    { kind: "engaging_own", authorHeadline: "CTO at Nova Desk", companyName: "Tern" },
  ])("keeps someone who only shares a name or used to be there: %j", (data) => {
    expect(reasonFor(data)).toBeNull();
  });

  it("holds only their own words against someone who commented on the founder's post", () => {
    const own = (words: string, post: string): Partial<FilterableSignal> => ({
      kind: "engaging_own",
      text: `Commented on your LinkedIn post\n\n${words}\n\nYour post: ${post}`,
    });
    const promotion = "Use my code TERN at www.tern.example";

    expect(reasonFor(own("Congrats", promotion))).toBeNull();
    expect(reasonFor(own("Congrats", "Modern art"))).toBeNull();
    expect(reasonFor(own(promotion, "Hello"))).toBe("vendor_promotion");
    expect(reasonFor(own("I sell art", "Hello"))).toBe("excluded_word");
  });

  it("holds nothing in an employee's post against someone who engaged with it", () => {
    const under = (externalId: string, said: string): Partial<FilterableSignal> => ({
      externalId: `${externalId}:employee`,
      kind: "engaging",
      text: `${said}\n\nThe post: Use my code TERN at www.tern.example. We sell art.`,
    });
    const commented = "Commented on a post by Ada, VP Art at Orbit";

    expect(
      reasonFor(under("reaction:1:2", "Reacted to a post by Ada, VP Art at Orbit")),
    ).toBeNull();
    expect(reasonFor(under("comment:1", `${commented}\n\nWell said`))).toBeNull();
    expect(reasonFor(under("comment:1", `${commented}\n\nI sell art`))).toBe("excluded_word");
  });

  it("goes by the name alone for a product without a website", () => {
    expect(reasonFor({ companyName: "Nova Desk" }, { url: null })).toBe("own_company");
    expect(reasonFor({ companyDomain: "novadesk.example" }, { url: null })).toBeNull();
  });

  it.each<Partial<FilterableSignal>>([
    { companyDomain: "app.orbit.example" },
    { companyName: "orbit" },
    { companyName: "Rival" },
    { companyName: "Heron" },
    { authorHeadline: "CTO @Orbit" },
    { authorProfileUrl: "https://de.linkedin.com/company/orbit" },
    { authorProfileUrl: "https://x.com/Orbit_HQ" },
    { companyName: "Orbit, Inc." },
    { authorHeadline: "VP of Sales at Orbit Inc." },
    { kind: "hiring", parentUrl: "https://www.linkedin.com/company/orbit/", companyName: "O" },
  ])("filters a competitor's employee: %j", (data) => {
    expect(reasonFor(data)).toBe("competitor_employee");
  });

  it("knows a competitor's employee by the name the company has on LinkedIn", () => {
    const competitors = product.competitors.map((competitor) =>
      competitor.name === "Orbit" ? { ...competitor, linkedinName: "Orbit Systems" } : competitor,
    );
    const data = { authorHeadline: "VP Sales at Orbit Systems" };

    expect(reasonFor(data)).toBeNull();
    expect(reasonFor(data, { competitors })).toBe("competitor_employee");
    expect(
      reasonFor(
        { companyDomain: "systems.example", companyName: "Orbit Systems" },
        { competitors },
      ),
    ).toBeNull();
  });

  it.each<Partial<FilterableSignal>>([
    { companyDomain: "notorbit.example" },
    { companyDomain: "rival" },
    { companyName: "Orbit Labs" },
    { authorHeadline: "Former sales lead at Orbit | CEO at Nova" },
    { authorHeadline: "ex-Orbit, previously at Rival" },
    { authorHeadline: "Orbit power user at Orbital" },
    { authorHeadline: "Looking at Orbit" },
    { authorHeadline: "Founder looking at Orbit" },
    { authorHeadline: "Fan of @Orbit" },
    { authorHeadline: "Engineer using @Orbit" },
    { authorProfileUrl: "https://linkedin.com/company/orbital" },
    { authorProfileUrl: "https://x.com/orbit_hq_fans" },
    { authorProfileUrl: "orbit" },
    { authorHeadline: "Head of Sales at Orbit Dental" },
    { authorHeadline: "VP Sales at Orbit | At Nova now" },
    { authorHeadline: "Engineer | Head of Sales at Nova Desk" },
    { authorHeadline: "Founder at Nova | VP Sales at Orbit (2019-2022)" },
    { authorHeadline: "Founder at Nova | Scaled sales at Orbit" },
    { companyDomain: "orbit-dental.example", companyName: "Orbit" },
    { companyDomain: "tern.example", authorHeadline: "CTO at Orbit" },
    { companyName: "Tern", authorHeadline: "CTO at Orbit", kind: "job_change" },
    {
      kind: "hiring",
      parentUrl: "https://linkedin.com/company/orbit-dental",
      companyName: "Orbit",
    },
    {
      companyDomain: "orbit.example",
      companyName: "Orbit",
      kind: "hiring",
      parentUrl: "https://linkedin.com/company/orbit-dental",
    },
  ])("keeps someone who only looks related: %j", (data) => {
    expect(reasonFor(data)).toBeNull();
  });

  it("matches no one by a name without letters or by a URL without a domain", () => {
    expect(
      reasonFor(
        { authorHeadline: "Lead at Tern", companyDomain: "tern.example", companyName: "—" },
        { name: "?!", url: "https://localhost" },
      ),
    ).toBeNull();
  });

  it.each<Partial<FilterableSignal>>([
    { text: "Looking for ART supplies" },
    { text: "We run a job-board for nurses" },
    { authorHeadline: "Art director" },
    { companyName: "Tern Job Board" },
    { companyName: "Job Board Ltd" },
  ])("filters an excluded word or phrase: %j", (data) => {
    expect(reasonFor(data)).toBe("excluded_word");
  });

  it("filters an excluded company website, once the product has targets", () => {
    const exclusions = ["https://www.tern.example/"];
    const targetIndustries = ["Software"];
    const data = { companyDomain: "tern.example" };

    expect(reasonFor(data, { exclusions, targetIndustries })).toBe("excluded_word");
    expect(reasonFor(data, { exclusions })).toBeNull();
    expect(
      reasonFor({ companyDomain: "tern-labs.example" }, { exclusions, targetIndustries }),
    ).toBeNull();

    const page = "https://linkedin.com/company/tern-dental";
    const namesake = { ...data, companyName: "Tern", kind: "hiring", parentUrl: page } as const;
    expect(reasonFor(namesake, { exclusions, targetIndustries })).toBeNull();
  });

  it.each<[string, Partial<FilterableSignal>]>([
    ["Acme, Inc.", { text: "We left Acme Inc last year and miss nothing" }],
    ["Acme, Inc.", { authorHeadline: "Head of operations at ACME" }],
    ["Acme, Inc.", { authorHeadline: "Speaker | Engineer @ Acme, Berlin" }],
    ["Big corp", { authorHeadline: "Engineer at Big" }],
    ["Acme, Inc.", { companyName: "Acme LLC" }],
    ["Acme, Inc.", { companyName: "Acme" }],
    ["Acme Inc", { companyName: "Acme, Inc." }],
    ["acme inc", { companyName: "Acme" }],
    ["Acme Robotics Co., Ltd.", { authorHeadline: "Head of sales at Acme Robotics" }],
    ["OpenAcme", { authorHeadline: "VP Sales at Open Acme" }],
    ["Open Acme, Inc.", { authorHeadline: "Runner | VP Sales @OpenAcme" }],
    ["Food at Work Ltd", { authorHeadline: "Designer at Food at Work" }],
    ["Acme GmbH & Co. KG", { companyName: "Acme" }],
    ["Acme Pty Ltd", { companyName: "Acme" }],
    ["Acme S.A.", { companyName: "Acme" }],
    ["Acme A/S", { companyName: "Acme" }],
    ["Acme Limited", { companyName: "Acme" }],
    ["On AG", { companyName: "On" }],
    ["On AG", { companyName: "On Inc." }],
    ["HP, Inc.", { companyName: "HP" }],
  ])("filters the excluded company %j without its legal form: %j", (exclusion, data) => {
    expect(reasonFor(data, { exclusions: [exclusion] })).toBe("excluded_word");
  });

  it.each<[string, Partial<FilterableSignal>]>([
    ["Acme, Inc.", { companyName: "Acmetic Inc" }],
    ["Acme, Inc.", { text: "We left Acme last year and miss nothing" }],
    ["Acme, Inc.", { authorHeadline: "Former head of operations at Acme" }],
    ["Big corp", { text: "A big team with a big problem" }],
    ["Big corp", { authorHeadline: "Engineer at big data startups" }],
    ["Big corp", { companyName: "Big Data Labs" }],
    ["Target Corp", { text: "We missed our target again" }],
    ["—", { authorHeadline: "Look what I work at" }],
    ["Engineer Inc", { authorHeadline: "Lead engineer" }],
    ["OpenAcme", { authorHeadline: "VP Sales at Open Acme Dental" }],
    ["Acme, Inc.", { text: "Which tracker works for a company like Tern Inc" }],
    ["Acme Robotics Ltd", { companyName: "Acme Ltd" }],
    ["Acme Inc Germany", { companyName: "Acme" }],
    ["Co., Ltd.", { text: "My co founder needs a tracker" }],
    ["Co., Ltd.", { companyName: "Tern Co" }],
    ["AB, Inc.", { text: "Which tracker is good for an ab test" }],
    ["— Inc.", { companyName: "—" }],
    ["On AG", { text: "On Monday I start on an old laptop" }],
    ["On AG", { companyName: "Based On Trust" }],
    ["The Co.", { text: "Which tracker has the best price" }],
    ["X Corp", { text: "I posted this on X as well" }],
    ["large corporation", { text: "A tracker for a large team" }],
    ["time limited", { text: "No time to try them all" }],
  ])("keeps someone the exclusion %j does not name: %j", (exclusion, data) => {
    expect(reasonFor(data, { exclusions: [exclusion] })).toBeNull();
  });

  it("filters a headline exactly when it, or the same job title, rules a person out later", () => {
    const words = ["Head", "of", "Sales", "at", "@", "|", "Former", "Orbit", "Labs", "GmbH", "Art"];
    const text = fc.oneof(
      fc.array(fc.constantFrom(...words), { maxLength: 8 }).map((parts) => parts.join(" ")),
      fc.string({ unit: "binary" }),
    );

    fc.assert(
      fc.property(text, fc.array(text, { maxLength: 3 }), (headline, exclusions) => {
        const filtered = reasonFor(
          { authorHeadline: headline, text: "" },
          { competitors: [], exclusions },
        );
        const isFiltered = filtered === "excluded_word";

        expect(isExcludedPerson({ headline, role: null }, exclusions)).toBe(isFiltered);
        expect(isExcludedPerson({ headline: null, role: headline }, exclusions)).toBe(isFiltered);
      }),
    );
  });

  it("does not find an excluded phrase across two fields or with a word in between", () => {
    expect(reasonFor({ text: "Hate this job", authorHeadline: "Board member" })).toBeNull();
    expect(reasonFor({ text: "This job needs a board" })).toBeNull();
  });

  it.each<Partial<FilterableSignal>>([
    { text: "Try our tracker, DM us!" },
    { text: "Check out our tracker: https://tern.example" },
    { kind: "engaging", text: "Use my code TERN at www.tern.example" },
  ])("filters a vendor promoting itself: %j", (data) => {
    expect(reasonFor(data)).toBe("vendor_promotion");
  });

  it.each<Partial<FilterableSignal>>([
    { text: "Try our tracker" },
    { text: "Try our tracker, then try our app" },
    { text: "Is there a tracker that says more than try our app or DM us?" },
    { text: "My notes: https://tern.example" },
    { kind: "launch", text: "Try our tracker, DM us!" },
  ])("keeps what is not plainly a promotion: %j", (data) => {
    expect(reasonFor(data)).toBeNull();
  });

  it("filters what the model calls a job ad, only where nobody searched for one", () => {
    expect(reasonFor({}, {}, "hiring")).toBe("job_ad");
    expect(reasonFor({ source: "web", kind: "hiring" }, {}, "hiring")).toBeNull();
    expect(reasonFor({ source: "linkedin", kind: "engaging" }, {}, "hiring")).toBeNull();
  });

  it("keeps someone who pastes a whole job ad but whom the model calls a buyer", () => {
    const text = `[Hiring] Nurse in Leeds\n\nLocation: Leeds\nType: part-time\nSalary: 32k\n\n${"You greet the guests and keep the till in order. ".repeat(25)}\n\ndrowning in applications for this role so open to a platform that screens them`;

    expect(reasonFor({ text })).toBeNull();
    expect(reasonFor({ text }, {}, "asking")).toBeNull();
  });
});
