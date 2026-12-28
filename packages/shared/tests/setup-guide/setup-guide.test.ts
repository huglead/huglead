import { describe, expect, it } from "vitest";
import { emails } from "../../src/constants/email.constant.js";
import { MCP_URL } from "../../src/constants/mcp.constant.js";
import { setupGuide } from "../../src/setup-guide/index.js";

const APP_URL = "https://leads.acme.example";
const beta = setupGuide("beta", APP_URL);
const paid = setupGuide("paid", APP_URL);

const ABOUT_PAYING =
  /\$|\b(?:billing|checkout|paid|pay|paying|payment|pays|price|pricing|subscribe|subscription)\b/iu;

function stepsOf(guide: string): string[] {
  return guide.match(/^## .+$/gmu) ?? [];
}

describe("setupGuide", () => {
  it.each([
    ["beta", beta],
    ["paid", paid],
  ])("sends nobody from another installation to huglead.com in the %s stage", (_stage, guide) => {
    const own = guide.replaceAll(MCP_URL, "").replaceAll(emails.support, "");

    expect(own).not.toContain("huglead.com");
    expect(own).toContain("the same Huglead account they use on leads.acme.example.");
  });

  it("has no price, checkout or payment during the beta", () => {
    expect(beta).not.toMatch(ABOUT_PAYING);
    expect(paid).toMatch(ABOUT_PAYING);
  });

  it("numbers the same steps in both stages, and ends the beta at the first leads", () => {
    const steps = stepsOf(paid);

    expect(stepsOf(beta)).toEqual(
      steps.filter((step) => step !== "## 7. Hand over the checkout link"),
    );
    expect(steps).toContain("## 7. Hand over the checkout link");
  });
});
