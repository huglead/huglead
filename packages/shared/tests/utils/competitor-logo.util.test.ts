import { describe, expect, it } from "vitest";
import { keptLogo } from "../../src/utils/competitor-logo.util.js";

const PAGE = "https://linkedin.com/company/orca";
const LOGO = "https://media.brand.dev/orca.png";

describe("keptLogo", () => {
  it.each([
    ["nothing changed", { domain: "orca.example", linkedinUrl: PAGE }, LOGO],
    ["another website", { domain: "orca.build", linkedinUrl: PAGE }, null],
    ["another website and page", { domain: "orca.build", linkedinUrl: `${PAGE}-build` }, null],
    ["a corrected page", { domain: "orca.example", linkedinUrl: `${PAGE}-build` }, LOGO],
    ["a page less", { domain: "orca.example", linkedinUrl: null }, LOGO],
  ])("answers for %s", (_case, changed, logo) => {
    const known = { domain: "orca.example", linkedinUrl: PAGE, logoUrl: LOGO };

    expect(keptLogo(known, changed)).toBe(logo);
  });

  it.each([
    ["the same page", PAGE, LOGO],
    ["another page", `${PAGE}-build`, null],
  ])("goes by the page when no website is known, for %s", (_case, linkedinUrl, logo) => {
    const known = { domain: null, linkedinUrl: PAGE, logoUrl: LOGO };

    expect(keptLogo(known, { domain: "orca.example", linkedinUrl })).toBe(logo);
  });

  it("keeps the logo when a link that was missing is added", () => {
    const known = { domain: "orca.example", linkedinUrl: null, logoUrl: LOGO };

    expect(keptLogo(known, { domain: "orca.example", linkedinUrl: PAGE })).toBe(LOGO);
  });
});
