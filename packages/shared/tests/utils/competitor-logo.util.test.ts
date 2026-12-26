import { describe, expect, it } from "vitest";
import { keptLogo } from "../../src/utils/competitor-logo.util.js";

const PAGE = "https://linkedin.com/company/orca";
const LOGO = "https://media.brand.dev/orca.png";

describe("keptLogo", () => {
  it.each([
    ["nothing changed", { domain: "orca.example", linkedinUrl: PAGE }, LOGO],
    ["another website", { domain: "orca.build", linkedinUrl: PAGE }, null],
    ["another page", { domain: "orca.example", linkedinUrl: `${PAGE}-build` }, null],
    ["a page less", { domain: "orca.example", linkedinUrl: null }, null],
  ])("answers for %s", (_case, changed, logo) => {
    const known = { domain: "orca.example", linkedinUrl: PAGE, logoUrl: LOGO };

    expect(keptLogo(known, changed)).toBe(logo);
  });

  it("keeps the logo when a link that was missing is added", () => {
    const known = { domain: "orca.example", linkedinUrl: null, logoUrl: LOGO };

    expect(keptLogo(known, { domain: "orca.example", linkedinUrl: PAGE })).toBe(LOGO);
  });
});
