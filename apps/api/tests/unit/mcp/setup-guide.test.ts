import { emails, MCP_URL, routes, SETUP_GUIDE_URL } from "@huglead/shared/constants";
import { setupGuides } from "@huglead/shared/setup-guide";
import { describe, expect, it } from "vitest";
import { loadTools } from "../../../src/engine/tools/registry.js";
import { setupTools } from "../../../src/mcp/setup/setup-tools.js";

const { origin } = new URL(SETUP_GUIDE_URL);
const beta = [routes.connect, routes.onboardingNewOrganization];

function namedIn(guide: string, pattern: RegExp): string[] {
  return [...new Set(guide.match(pattern))].toSorted();
}

describe.each([
  { guide: setupGuides.beta, paths: beta, stage: "beta" },
  { guide: setupGuides.paid, paths: [...beta, routes.pricing], stage: "paid" },
])("the public setup guide in the $stage stage", ({ guide, paths }) => {
  it("names every tool that works during the setup, and no other one", async () => {
    const toolNames = (await loadTools()).map(({ name }) => name);
    const usable = [...setupTools.keys()].toSorted();

    expect(toolNames).toEqual(expect.arrayContaining(usable));
    expect(namedIn(guide, /\b(?:confirm|get|list|manage|record|set|update)_[a-z_]+/gu)).toEqual(
      usable,
    );
  });

  it("sends agents and people to addresses that exist", () => {
    expect(namedIn(guide, /https:\/\/[a-z./?=]+[a-z]/gu)).toEqual(
      [MCP_URL, ...paths.map((path) => `${origin}${path}`)].toSorted(),
    );
    expect(guide).toContain(emails.support);
  });
});
