import { describe, expect, it } from "vitest";
import {
  employersIn,
  isStaffOf,
  statedEmployer,
  statedJobTitle,
} from "../../../../src/engine/grading/headline-jobs.js";
import { isSameCompanyName } from "../../../../src/engine/targeting/company-name.js";

const stated = (headline: string) => [statedJobTitle(headline), statedEmployer(headline)];

describe("statedEmployer", () => {
  it.each([
    ["Social media manager at Orbit Labs", "Orbit Labs"],
    ["Coffee lover | Head of Growth @Orbit, ex-Nova", "Orbit"],
    ["Director of Paid Social At Orbit - helping brands grow", "Orbit"],
    ["Working at Orbit (part-time)", "Orbit"],
    ["Procurement buyer at Clay Orbit", "Clay Orbit"],
    ["Head of Audit at Orbit and Sons", "Orbit and Sons"],
    ["Marketing lead at Bank of Orbit & Sons Inc.", "Bank of Orbit & Sons Inc"],
    ["Founder at 99orbits 🚀", "99orbits"],
    ["Head of Growth at Scale Orbit", "Scale Orbit"],
    ["Past CTO at Nova | Founder at Orbit", "Orbit"],
    ["CTO at Orbit (ex-Nova)", "Orbit"],
    ["Designer at orbit.example | Engineer at Nova.io", "Nova.io"],
    ["広報 marketing at 株式会社オービット", "株式会社オービット"],
  ])("reads the employer from %s", (headline, employer) => {
    expect(statedEmployer(headline)).toBe(employer);
  });

  it.each([
    null,
    "",
    "Social media manager",
    "Marketer at a small studio",
    "Engineer at heart",
    "founder @orbithq",
    "Former head of growth at Orbit",
    "Past CTO at Orbit",
    "Previous: CTO at Orbit",
    "Was CTO at Orbit",
    "CTO at Orbit (until 2023)",
    "Looking for a marketing role at Orbit",
    "Seeking product roles at Orbit",
    "Marketing student at University of Orbit",
    "I help every founder at Orbit",
    "Helping sales teams at B2B SaaS companies grow",
    "Speaker at Orbit",
    "Trusted by every buyer in retail at Orbit",
    "Founder at 19",
    "Founder at Stealth Startup",
    "Freelance designer at Self-Employed",
    "Founder at Orbit and Head of Growth at Nova",
    "Engineer at O.R. Bit",
    "Director at St. Orbit",
    "Director at Banco de Orbit",
    "Director at One Two Three Four Five Six",
    "CMO at Orbit helping brands grow",
    "Founder at Orbit & Angel Investor",
    "CEO at Orbit and Board Member",
    "Driving Growth at Scale",
    "Growth at All Costs",
    "Engineer at Heart",
    "Head of Sales at B2B SaaS Startup",
  ])("finds no employer in %s", (headline) => {
    expect(statedEmployer(headline)).toBeNull();
  });
});

describe("a title of a company", () => {
  it.each([
    ["Founder of Orbit", "Founder", "Orbit"],
    ["Founder of Orbit | Helping studios", "Founder", "Orbit"],
    ["🚀 Co-Founder & CEO of Orbit Labs | Runner", "Co-Founder & CEO", "Orbit Labs"],
    ["Founder and CTO of Orbit (hiring!)", "Founder and CTO", "Orbit"],
    ["Ex-Tern | Founder of Orbit - Head of Growth", "Founder", "Orbit"],
    ["Head of Growth | Founder of Orbit", "Founder", "Orbit"],
    ["Founder of Atlas", "Founder", "Atlas"],
    ["Founder of Orbit AI", "Founder", "Orbit AI"],
    ["Founder of Orbit Products Ltd", "Founder", "Orbit Products Ltd"],
    ["CEO of @Orbit", "CEO", "Orbit"],
    ["Owner of Orbit Bakery LLC", "Owner", "Orbit Bakery LLC"],
    ["Chief Executive Officer of Orbit Inc.", "Chief Executive Officer", "Orbit Inc"],
    ["CTO of Growth at Orbit", "CTO of Growth", "Orbit"],
    ["Founder of Orbit | CTO at Nova", "CTO", "Nova"],
    ["Founder of Orbit, now at Nova", null, "Nova"],
    ["Founder of Orbit | Now CEO at Nova", null, "Nova"],
  ])("reads what %s states", (headline, title, employer) => {
    expect(stated(headline)).toEqual([title, employer]);
  });

  it.each([
    "Head of Growth",
    "VP of Marketing",
    "Director of Sales",
    "Chief of Staff",
    "Managing Director of Investment Banking",
    "Product Owner of Checkout",
    "COO of Retail Banking",
    "CTO of Payments",
    "CTO of Consumer Products",
    "CPO of People and Culture",
    "CFO of Healthcare Division",
    "CEO of California",
    "CEO of Benelux",
    "CEO of EMEA Region",
    "CFO of UK & Ireland",
    "Owner of Rental Properties",
    "Owner of Family Business",
    "Owner of Dental Practice",
    "Proud Owner of Two Dogs",
    "CEO of My Own Life",
    "Founder of E-commerce Brands",
    "Founder of Recruitment Agency",
    "Founder of Two Restaurants",
    "Founder of Digital Nomads",
    "Founder of Accounting Software",
    "Founder of Orbit and Nova",
    "Founder of Orbit & Nova",
    "Founder of Multiple Ventures",
    "Founder of B2B SaaS Startup",
    "Founder Of The Year",
    "Assistant to the CEO of Orbit",
    "Ex-Founder of Orbit",
    "Founder of Orbit (2015-2020)",
    "Founder of Orbit, 2015 to 2020",
    "Founder of Orbit (closed)",
    "Owner of Orbit (closed)",
    "Founder of Orbit (acquired by Nova)",
    "Founder of Orbit, sold to Nova",
    "Founder of Orbit | Now building Nova",
    "Founder of Orbit, currently CEO of Nova",
    "Founder of Orbit and CEO of Nova",
  ])("invents no company for %s", (headline) => {
    expect(stated(headline)).toEqual([null, null]);
  });
});

describe("employersIn", () => {
  const isEmployedBy = (headline: string | null, company: string) =>
    employersIn(headline).some((employer) => isSameCompanyName(employer, company));

  it.each([
    ["VP Sales at Orbit", "Orbit"],
    ["VP Sales @Orbit | Runner", "Orbit"],
    ["VP Sales at ORBIT LLC", "Orbit, Inc."],
    ["vp sales at orbit", "Orbit"],
    ["VP Sales at Orbit - helping brands grow", "Orbit"],
    ["VP Sales at Orbit helping brands grow", "Orbit"],
    ["Product at Remote", "Remote"],
    ["VP Sales at orbit.example helping brands grow", "orbit.example"],
    ["VP Sales, Orbit", "Orbit"],
    ["VP Sales, orbit.example", "orbit.example"],
    ["VP, Sales, Orbit, Inc.", "Orbit"],
    ["Ex-Nova | Head of Growth, Orbit", "Orbit"],
    ["Founder of Orbit", "Orbit"],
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
    ["CTO at Orbit, on leave until May", "Orbit"],
    ["VP Sales at Nova (past), CTO at Orbit", "Orbit"],
    ["Retired athlete, CTO at Orbit", "Orbit"],
    ["Retired | Now advisor and partner at Orbit", "Orbit"],
    ["Helping teams get past quota as VP Sales at Orbit", "Orbit"],
    ["Known for growth, CTO at Orbit", "Orbit"],
  ])("reads from %j that its author works at %s", (headline, company) => {
    expect(isEmployedBy(headline, company)).toBe(true);
  });

  it.each([
    [null, "Orbit"],
    ["Former VP Sales, Orbit", "Orbit"],
    ["Ex-VP Sales at Orbit", "Orbit"],
    ["VP Sales, previously at Orbit", "Orbit"],
    ["VP Sales, formerly Orbit", "Orbit"],
    ["VP Sales at Orbit Dental", "Orbit"],
    ["VP Sales, Orbit Dental", "Orbit"],
    ["Meet me at Orbit", "Orbit"],
    ["Runner, Orbit", "Orbit"],
    ["Product Designer, Nova, Orbit", "Orbit"],
    ["VP Sales, —", "?!"],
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
  ])("does not read from %j that its author works at %s", (headline, company) => {
    expect(isEmployedBy(headline, company)).toBe(false);
  });
});

describe("isStaffOf", () => {
  it.each([
    "Engineer at Nova",
    "Coffee lover | Building @Nova",
    "Nova",
    "Founder of Nova - design for studios",
    "CEO at Nova (hiring!)",
  ])("knows a colleague by %s", (headline) => {
    expect(isStaffOf(headline, ["nova"])).toBe(true);
  });

  it.each([
    null,
    "Founder of Nova Health",
    "Ex engineer at Nova",
    "Founder at Orbit, past engineer at Nova",
    "Looking for a role at Nova",
    "Watching every nova",
  ])("does not take %s for one", (headline) => {
    expect(isStaffOf(headline, ["nova"])).toBe(false);
  });

  it("does not take a common word for the company", () => {
    expect(isStaffOf("Helping teams sell at scale", ["scale"])).toBe(false);
  });
});
