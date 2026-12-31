import { emails, MCP_URL, routes } from "@huglead/shared/constants";
import { setupGuide } from "@huglead/shared/setup-guide";
import { describe, expect, it } from "vitest";
import { loadTools } from "../../../src/engine/tools/registry.js";
import { setupTools } from "../../../src/mcp/setup/setup-tools.js";

// Loaded here, since a busy machine can need longer for all tools than a test may take.
const toolNames = (await loadTools()).map(({ name }) => name);

const APP_URL = "https://leads.acme.example";
const beta = [routes.connect, routes.onboardingNewOrganization];

function namedIn(guide: string, pattern: RegExp): string[] {
  return [...new Set(guide.match(pattern))].toSorted();
}

describe.each([
  { guide: setupGuide("beta", APP_URL), paths: beta, stage: "beta" },
  { guide: setupGuide("paid", APP_URL), paths: [...beta, routes.pricing], stage: "paid" },
])("the public setup guide in the $stage stage", ({ guide, paths }) => {
  it("names every tool that works during the setup, and no other one", () => {
    const usable = [...setupTools.keys()].toSorted();

    expect(toolNames).toEqual(expect.arrayContaining(usable));
    expect(
      namedIn(guide, /\b(?:confirm|create|get|list|manage|record|set|update)_[a-z_]+/gu),
    ).toEqual(usable);
  });

  it("sends agents and people to addresses that exist", () => {
    expect(namedIn(guide, /https:\/\/[a-z./?=]+[a-z]/gu)).toEqual(
      [MCP_URL, ...paths.map((path) => `${APP_URL}${path}`)].toSorted(),
    );
    expect(guide).toContain(emails.support);
  });
});
