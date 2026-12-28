import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ProfileClues,
  searchProfiles,
} from "../../../../src/engine/enrichment/profile-search.js";
import type { ProviderUsageInput } from "../../../../src/engine/usage.js";
import { answerFetch, installFetchRoutes } from "../../../helpers/fetch-routes.js";
import { SEARCH_URL } from "../../../helpers/web-answers.js";

vi.mock("../../../../src/env.js", () => ({ env: { CONTEXT_DEV_API_KEY: "context-test-key" } }));

const ROBIN = "https://linkedin.com/in/robin-orbit";
const CLUES: ProfileClues = { companies: ["Acme"], fullName: "Robin Vega", place: "Acme" };

const usage: ProviderUsageInput[] = [];

interface Result {
  description?: string | null;
  title?: string | null;
  url?: string;
}

function answer(...results: Result[]): Request[] {
  return answerFetch(SEARCH_URL, () =>
    Response.json(
      { results: results.map((result) => ({ url: ROBIN, ...result })) },
      { headers: { "X-Credits-Used": "1" } },
    ),
  );
}

async function search(clues: Partial<ProfileClues> = {}) {
  return searchProfiles({ ...CLUES, ...clues }, async (row) => {
    usage.push(row);
  });
}

beforeEach(() => {
  usage.length = 0;
  installFetchRoutes();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchProfiles", () => {
  it("asks once for LinkedIn pages of the name and the company", async () => {
    const requests = answer({ title: "Robin Vega - Founder - Acme | LinkedIn" });

    await expect(search()).resolves.toEqual([{ name: "Robin Vega", profileUrl: ROBIN }]);
    expect(requests).toHaveLength(1);
    await expect(requests[0]?.json()).resolves.toEqual({
      index: { id: "web", includeDomains: ["linkedin.com"] },
      limit: 10,
      query: "Robin Vega Acme",
    });
    expect(usage).toEqual([
      { provider: "context_dev", operation: "web.search", units: 1, costMicros: 2000 },
    ]);
  });

  it.each([
    { result: { title: "Robin Vega - Acme | LinkedIn" }, says: "the company in its title" },
    {
      result: { description: "Founder at Acme. Lisbon.", title: "Robin Vega | LinkedIn" },
      says: "the company in its description",
    },
    { result: { title: "RÓBIN VEGA – CEO – acme" }, says: "both in other letters" },
    { result: { title: "Robin Vega - Acme Inc. | LinkedIn" }, says: "the company's legal name" },
    { result: { title: "Robin Vega, MBA - CEO, Acme | LinkedIn" }, says: "a job at the company" },
    {
      clues: { companies: ["getpaid"] },
      result: { title: "Robin Vega - Get Paid | LinkedIn" },
      says: "the name of the site in two words",
    },
    {
      clues: { companies: ["Vega"], fullName: "Robin Vega" },
      result: { title: "Robin Vega - Vega | LinkedIn" },
      says: "a company with the person's own name",
    },
  ])("takes a result that has $says", async ({ clues, result }) => {
    answer(result);
    await expect(search(clues)).resolves.toMatchObject([{ profileUrl: ROBIN }]);
  });

  it.each([
    { result: { title: "Robin Vega - Chef - Nova | LinkedIn" }, says: "a namesake elsewhere" },
    { result: { title: "Kim Comet - Founder - Acme | LinkedIn" }, says: "a colleague" },
    {
      result: { description: "Works with Robin Vega at Acme", title: "Kim Comet | LinkedIn" },
      says: "somebody who only mentions them",
    },
    { result: { title: "Robin Vega - Acme Foods | LinkedIn" }, says: "a longer company name" },
    { result: { title: "Robin Vegas - Acme | LinkedIn" }, says: "a longer last name" },
    {
      clues: { companies: ["Vega"] },
      result: { title: "Robin Vega - Chef - Nova | LinkedIn" },
      says: "the company's name only as their own",
    },
    { result: {}, says: "no text" },
    {
      result: { title: "Robin Vega - Acme", url: "https://linkedin.com/company/acme" },
      says: "the page of a company",
    },
    {
      result: { title: "Robin Vega - Acme", url: "https://linkedin.com/in/ACoAAExampleRobin" },
      says: "a profile that has no readable address",
    },
    {
      result: { title: "Robin Vega - Acme", url: "https://nova.example/in/robin-vega" },
      says: "a page elsewhere",
    },
    { clues: { companies: ["&"] }, result: { title: "Robin Vega - Acme" }, says: "no known name" },
  ])("drops a result with $says", async ({ clues, result }) => {
    answer(result);
    await expect(search(clues)).resolves.toEqual([]);
  });

  it.each([
    ["Flow", "Cash flow management"],
    ["Flow", "Cash Flow Management. Works at Flow Traders"],
    ["Scale", "Engineering at scale"],
    ["Scale", "Growing teams At Scale"],
    ["Front", "Head of Front Office. Front desk"],
    ["Linear", "Linear algebra teacher, building linear models"],
    ["Ramp", "Helps founders ramp up. Ramp-up plans"],
    ["Notion", "Skills: Notion, Figma. Building Notion templates"],
    ["Substack", "Writes on Substack"],
    ["LinkedIn", "500+ connections on LinkedIn"],
  ])("does not know %s by the words of a namesake: %s", async (company, description) => {
    answer({ description, title: "Robin Vega - Accountant - Globex | LinkedIn" });
    await expect(search({ companies: [company] })).resolves.toEqual([]);
  });

  it.each([
    ["Flow", "Experience: Flow \u00B7 Education: Lisbon"],
    ["Flow", "Co-founder & CEO at Flow. Cash flow for studios."],
    ["Flow", "Founder & CEO, Flow"],
    ["Flow", "Building Flow in Lisbon"],
    ["Linear", "Engineer @Linear | ex Nova"],
    ["getpaid", "Founder of Get Paid Inc."],
  ])("knows %s by a job that names it: %s", async (company, description) => {
    answer({ description, title: "Robin Vega | LinkedIn" });
    await expect(search({ companies: [company] })).resolves.toHaveLength(1);
  });

  it("counts one profile once, and two different ones as two", async () => {
    const title = "Robin Vega - Acme | LinkedIn";
    const second = "https://linkedin.com/in/robin-vega-2";
    answer({ title }, { title, url: "https://uk.linkedin.com/in/Robin-Orbit/?trk=a" });
    await expect(search()).resolves.toHaveLength(1);

    answer({ title }, { title, url: second });
    await expect(search()).resolves.toEqual([
      { name: "Robin Vega", profileUrl: ROBIN },
      { name: "Robin Vega", profileUrl: second },
    ]);
  });

  it.each(["Meet Robin Vega of Acme", "Acme: Robin Vega on hiring", "Robin Vega Smith - Acme"])(
    "finds nobody by a title that is not theirs: %s",
    async (title) => {
      answer({ title });
      await expect(search()).resolves.toEqual([]);
    },
  );
});
