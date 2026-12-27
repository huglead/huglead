import { describe, expect, it } from "vitest";
import {
  companyDetailsText,
  companySearchQuery,
  companySearchText,
  type CompanyDetailsState,
  type CompanySearchState,
} from "../../src/lib/company-search";

describe("companySearchQuery", () => {
  it.each([
    ["acme", "acme"],
    ["  Acme,  Inc. ", "acme, inc."],
    ["\u682a\u5f0f\u4f1a\u793e", "\u682a\u5f0f\u4f1a\u793e"],
  ])("searches for %j", (text, query) => {
    expect(companySearchQuery(text)).toBe(query);
  });

  it.each([
    "",
    "ac",
    "a - c !",
    "globex.example",
    "https://globex.example/about",
    "linkedin.com/company/globex",
    "linkedin.com/in/jane-doe",
    "jane@globex.example",
    "a".repeat(81),
  ])("never sends %j", (text) => {
    expect(companySearchQuery(text)).toBeNull();
  });
});

const COMPANY = {
  description: null,
  linkedinUrl: "https://linkedin.com/company/globex",
  logoUrl: null,
  name: "Globex",
};

describe("companySearchText", () => {
  it.each<[CompanySearchState, string | null]>([
    [{ status: "idle" }, null],
    [{ status: "searching" }, "Searching\u2026"],
    [{ companies: [COMPANY], status: "found" }, null],
    [{ companies: [], status: "found" }, "No company found on LinkedIn."],
    [{ reason: "offline", status: "stopped" }, "You're offline. You can fill it in yourself."],
    [
      { reason: "limit_reached", status: "stopped" },
      "You've reached the search limit. You can fill it in yourself.",
    ],
  ])("says what the search does: %j", (search, text) => {
    expect(companySearchText(search)).toBe(text);
  });
});

describe("companyDetailsText", () => {
  const found: CompanyDetailsState = {
    details: { domain: null, linkedinUrl: null, logoUrl: null, xHandle: null },
    status: "found",
  };

  it.each<[CompanyDetailsState, boolean, boolean, string | null]>([
    [{ status: "idle" }, true, true, null],
    [{ status: "searching" }, true, true, "Looking for its website and X account\u2026"],
    [found, true, true, "No website or X account found."],
    [found, true, false, "No website found."],
    [found, false, true, "No X account found."],
    [found, false, false, null],
    [
      { reason: "offline", status: "stopped" },
      true,
      true,
      "You're offline. You can fill in the rest yourself.",
    ],
  ])("says how the lookup goes: %j, website empty %s, X empty %s", (search, website, x, text) => {
    expect(companyDetailsText(search, { website, x })).toBe(text);
  });
});
