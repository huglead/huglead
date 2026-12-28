import { describe, expect, it } from "vitest";
import {
  type CurrentJob,
  currentJobOf,
  type Employer,
  isJobAt,
  seatOf,
} from "../../../../src/engine/enrichment/current-job.js";

const NOWHERE: Employer = { domain: null, name: null };

function job(title: string | null, companyName: string | null, more: Partial<CurrentJob> = {}) {
  return { companyDomain: null, companyName, startedAt: null, title, ...more };
}

const BOARD_SEAT = job("Board Trustee", "Bridge College", { companyDomain: "bridge.example" });
const REAL_JOB = job("Chairman and CEO", "Orbit", {
  companyDomain: "orbit.example",
  startedAt: { month: 2, year: 2014 },
});
const FOUNDER = job("Founder", "Nova", { startedAt: { year: 2020 } });

describe("currentJobOf", () => {
  it.each([
    {
      at: "the known website",
      employer: { domain: "orbit.example", name: null },
      expected: REAL_JOB,
      jobs: { main: FOUNDER, others: [BOARD_SEAT, REAL_JOB] },
    },
    {
      at: "the known name",
      employer: { domain: null, name: "Orbit, Inc." },
      expected: REAL_JOB,
      jobs: { main: FOUNDER, others: [REAL_JOB] },
    },
    {
      at: "the known company, even when it is a side seat",
      employer: { domain: null, name: "Bridge College" },
      expected: BOARD_SEAT,
      jobs: { main: REAL_JOB, others: [BOARD_SEAT] },
    },
    {
      at: "a real job before a board seat",
      employer: NOWHERE,
      expected: REAL_JOB,
      jobs: { main: BOARD_SEAT, others: [BOARD_SEAT, REAL_JOB] },
    },
    {
      at: "the main job when it is a real one",
      employer: NOWHERE,
      expected: REAL_JOB,
      jobs: { main: REAL_JOB, others: [FOUNDER] },
    },
    {
      at: "the job that started last when the main one is a side seat",
      employer: NOWHERE,
      expected: FOUNDER,
      jobs: { main: BOARD_SEAT, others: [job("Owner", "Tern"), REAL_JOB, FOUNDER] },
    },
    {
      at: "the only side seat",
      employer: NOWHERE,
      expected: BOARD_SEAT,
      jobs: { main: BOARD_SEAT, others: [] },
    },
    { at: "nothing", employer: NOWHERE, expected: null, jobs: { main: null, others: [] } },
  ])("picks the job at $at", ({ employer, expected, jobs }) => {
    expect(currentJobOf(jobs, employer)).toBe(expected);
  });

  it("counts the month when two jobs started in one year", () => {
    const march = job("Editor", "Nova", { startedAt: { month: 3, year: 2024 } });
    const may = job("Writer", "Tern", { startedAt: { month: 5, year: 2024 } });

    expect(currentJobOf({ main: null, others: [march, may] }, NOWHERE)).toBe(may);
  });

  it.each([
    "Board Member",
    "Trustee",
    "Strategic Advisor",
    "Adviser",
    "Advisory Council",
    "Non-Executive Director",
    "Angel Investor",
    "Mentor",
    "Volunteer",
    "Brand Ambassador",
    "Advisor to the CEO",
    "Advisor to Founders",
  ])("reads %s as a side seat", (title) => {
    const side = job(title, "Tern");
    expect(currentJobOf({ main: side, others: [FOUNDER] }, NOWHERE)).toBe(FOUNDER);
  });

  it.each([
    "Chairman of the Board and CEO",
    "Founder and board member",
    "Co-founder & investor",
    "Cofounder, advisor",
    "Chief Mentor",
    "Managing Partner and Investor",
    "President, Board",
    "Owner and volunteer",
    "Head of Investor Relations",
    "Dashboard Designer",
    null,
  ])("reads %s as a real job", (title) => {
    const main = job(title, "Tern");
    expect(currentJobOf({ main, others: [FOUNDER] }, NOWHERE)).toBe(main);
  });
});

describe("seatOf", () => {
  it.each([
    ["Founder", "founder"],
    ["Co-Founder & CEO", "founder"],
    ["Cofounder, advisor", "founder"],
    ["Former CEO, Founder", "founder"],
    ["Ex-Google founder", "founder"],
    ["Founder of Orbit, Assistant Professor", "founder"],
    ["Advisor to startups and founder of Orbit", "founder"],
    ["CEO", "ceo"],
    ["Chief Executive Officer", "ceo"],
    ["Chairman of the Board and CEO", "ceo"],
    ["CEO, former founder", "ceo"],
    ["CEO and advisor to founders", "ceo"],
    ["Advisor to the CEO", "side"],
    ["Advisor to Founders", "side"],
    ["Advisor to the Chief Executive", "side"],
    ["Strategic Advisor to our Co-Founder and CEO", "side"],
    ["Mentor for early-stage founders", "side"],
    ["Angel Investor in founders", "side"],
    ["Board Member, ex-CEO", "side"],
    ["Investor, former Chief Operating Officer", "side"],
    ["Trustee", "side"],
    ["Founder's Associate", "other"],
    ["Founder’s Associate", "other"],
    ["Founders Associate", "other"],
    ["Founders Office", "other"],
    ["CEO & Founder Executive Assistant", "other"],
    ["Former Co-Founder", "other"],
    ["Executive Assistant to the Founder & CEO", "other"],
    ["Chief of Staff to the CEO", "other"],
    ["Office of the CEO", "other"],
    ["Chief Mentor", "other"],
    ["Managing Partner and Investor", "other"],
    ["Owner, Board Member", "other"],
    ["Head of Sales", "other"],
    [null, "other"],
  ])("reads %s as %s", (title, seat) => {
    expect(seatOf(title)).toBe(seat);
  });
});

describe("isJobAt", () => {
  it.each([
    ["the same website", { domain: "orbit.example", name: null }, true],
    ["a part of the website", { domain: "app.orbit.example", name: null }, true],
    ["another legal form of the name", { domain: null, name: "orbit gmbh" }, true],
    ["a website that only ends the same", { domain: "myorbit.example", name: null }, false],
    ["another name", { domain: null, name: "Orbital Foods" }, false],
    ["nothing", NOWHERE, false],
  ])("compares a job with %s", (_, employer, expected) => {
    expect(isJobAt(REAL_JOB, employer)).toBe(expected);
  });

  it("does not match two companies without a name", () => {
    expect(isJobAt(job("Owner", null), NOWHERE)).toBe(false);
  });
});
