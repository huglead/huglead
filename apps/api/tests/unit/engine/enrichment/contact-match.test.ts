import { describe, expect, it } from "vitest";
import type { ContactClues } from "../../../../src/engine/enrichment/contact-clues.js";
import {
  describesPerson,
  hasOtherLastName,
  isPersonAskedFor,
} from "../../../../src/engine/enrichment/contact-match.js";

const LINKEDIN = "https://linkedin.com/in/robin-orbit";
const MEMBER_ID = "https://linkedin.com/in/ACoAAbCdEf";
const OTHER_LINKEDIN = "https://linkedin.com/in/robin-orbit-2";
const X = "https://x.com/robin_orbit";
const OTHER_X = "https://x.com/another_robin";
const ORBIT = { domain: "orbit.example", name: "Orbit" };
const ROBIN = { first: "Robin", last: "Orbit" };

const NOVA_JOBS = [{ companyDomain: "nova.example", companyName: "Nova" }];

const CLUES: ContactClues = {
  employer: { domain: null, name: null },
  linkedinUrl: null,
  name: null,
  xUrl: null,
};
const CANDIDATE = {
  jobs: [{ companyDomain: "orbit.example", companyName: "Orbit" }],
  name: "Robin Orbit",
  profileUrls: [LINKEDIN, X],
  score: 85,
};

describe("isPersonAskedFor", () => {
  it.each([
    { clues: { linkedinUrl: LINKEDIN }, why: "the LinkedIn address that was sent" },
    { clues: { xUrl: X }, why: "the X address that was sent" },
    {
      candidate: { profileUrls: [LINKEDIN] },
      clues: { linkedinUrl: MEMBER_ID },
      why: "a member id that LinkedIn writes in two ways",
    },
    {
      candidate: { profileUrls: [X] },
      clues: { linkedinUrl: LINKEDIN, name: ROBIN },
      why: "the name, when the address is all that can have led to them",
    },
    {
      candidate: { profileUrls: [OTHER_LINKEDIN] },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN },
      why: "another LinkedIn address of the same name at the same company",
    },
    {
      candidate: { profileUrls: [] },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN },
      why: "the name at the company, when the answer has no address",
    },
    { clues: { employer: ORBIT, name: ROBIN }, why: "the name at the company" },
    {
      candidate: { name: "Rob Orbit" },
      clues: { employer: ORBIT, name: ROBIN },
      why: "a short first name at the company",
    },
    {
      candidate: { jobs: [], score: 90 },
      clues: { employer: ORBIT, name: ROBIN },
      why: "the name alone, when the vendor is nearly certain and names no employer",
    },
    {
      candidate: { jobs: [{ companyDomain: null, companyName: null }], profileUrls: [], score: 90 },
      clues: { employer: ORBIT, name: ROBIN, xUrl: X },
      why: "the name alone, when only a job title is known",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [], score: 90 },
      clues: { name: ROBIN, xUrl: X },
      why: "the name alone, when no company was sent",
    },
  ])("accepts $why", ({ candidate, clues }) => {
    expect(isPersonAskedFor({ ...CLUES, ...clues }, { ...CANDIDATE, ...candidate })).toBe(true);
  });

  it.each([
    { candidate: { score: 79 }, clues: { linkedinUrl: LINKEDIN }, why: "a weak match" },
    {
      candidate: { name: "Kim Comet", profileUrls: ["https://linkedin.com/in/kim-comet"] },
      clues: { linkedinUrl: LINKEDIN },
      why: "someone with another LinkedIn profile",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [OTHER_LINKEDIN], score: 99 },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN },
      why: "a namesake elsewhere with another LinkedIn profile",
    },
    {
      candidate: { profileUrls: [OTHER_LINKEDIN], score: 99 },
      clues: { linkedinUrl: LINKEDIN, name: ROBIN },
      why: "a namesake with another LinkedIn profile, when no company can tell",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [OTHER_LINKEDIN, X] },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN, xUrl: X },
      why: "the X account of someone with another LinkedIn profile",
    },
    {
      candidate: { name: "Kim Comet", profileUrls: [OTHER_LINKEDIN] },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN },
      why: "a colleague",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [], score: 99 },
      clues: { employer: ORBIT, linkedinUrl: LINKEDIN, name: ROBIN },
      why: "a namesake elsewhere without an address",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [OTHER_LINKEDIN], score: 99 },
      clues: { employer: ORBIT, linkedinUrl: MEMBER_ID, name: ROBIN },
      why: "a namesake elsewhere, when the member id can't be compared",
    },
    {
      candidate: { name: "Kim Comet", profileUrls: [] },
      clues: { linkedinUrl: LINKEDIN, name: ROBIN },
      why: "someone with another name",
    },
    {
      candidate: { name: "Kim Orbit", score: 99 },
      clues: { employer: ORBIT, name: ROBIN },
      why: "a relative at the same company",
    },
    {
      candidate: { jobs: [{ companyDomain: null, companyName: "Nova" }], score: 100 },
      clues: { employer: ORBIT, name: ROBIN },
      why: "a namesake elsewhere, however certain the vendor is",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [LINKEDIN], score: 100 },
      clues: { employer: ORBIT, name: ROBIN, xUrl: X },
      why: "a namesake elsewhere whose X account the vendor does not know",
    },
    {
      candidate: { jobs: [], score: 89 },
      clues: { employer: ORBIT, name: ROBIN },
      why: "the name alone, when the vendor is less than certain",
    },
    {
      candidate: { profileUrls: [LINKEDIN, OTHER_X] },
      clues: { employer: ORBIT, name: ROBIN, xUrl: X },
      why: "a namesake at the company with another X account",
    },
    {
      candidate: { jobs: NOVA_JOBS, profileUrls: [OTHER_X], score: 100 },
      clues: { employer: ORBIT, name: ROBIN, xUrl: X },
      why: "a namesake with another X account, however certain the vendor is",
    },
    {
      candidate: { profileUrls: [LINKEDIN, OTHER_X], score: 100 },
      clues: { linkedinUrl: LINKEDIN, xUrl: X },
      why: "the LinkedIn profile of someone with another X account",
    },
    {
      candidate: { name: null },
      clues: { employer: ORBIT, name: ROBIN },
      why: "someone without a name",
    },
  ])("refuses $why", ({ candidate, clues }) => {
    expect(isPersonAskedFor({ ...CLUES, ...clues }, { ...CANDIDATE, ...candidate })).toBe(false);
  });
});

describe("describesPerson", () => {
  const { jobs, name, profileUrls } = CANDIDATE;
  const person = { jobs, name, profileUrls };

  it.each([
    { clues: { linkedinUrl: LINKEDIN }, expected: true, says: "their LinkedIn address" },
    { clues: { xUrl: X }, expected: true, says: "their X address" },
    { clues: { employer: ORBIT, name: ROBIN }, expected: true, says: "their name and company" },
    {
      clues: { employer: { domain: "nova.example", name: null }, name: ROBIN },
      expected: false,
      says: "their name and another company",
    },
    { clues: { name: ROBIN }, expected: false, says: "only their name" },
    { clues: { linkedinUrl: OTHER_LINKEDIN }, expected: false, says: "another address" },
  ])("answers $expected for $says", ({ clues, expected }) => {
    expect(describesPerson({ ...CLUES, ...clues }, person)).toBe(expected);
  });
});

describe("hasOtherLastName", () => {
  it.each([
    ["Robin Orbit", "Rob Orbit", false],
    ["Robin Orbit", "ROBIN ORBIT", false],
    ["Zoë D'Angelo", "Zoe D’Angelo", false],
    ["Robin Orbit", "Robin", false],
    ["Robin Orbit", "Kim Comet", true],
    ["Robin Orbit", "Kim M. Comet", true],
    [null, "Robin Orbit", true],
  ])("compares %s with the typed %s", (found, typed, expected) => {
    expect(hasOtherLastName(found, typed)).toBe(expected);
  });
});
