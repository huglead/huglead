import { describe, expect, it } from "vitest";
import { setupGuides } from "../../src/setup-guide/index.js";

const ABOUT_PAYING =
  /\$|\b(?:billing|checkout|paid|pay|paying|payment|pays|price|pricing|subscribe|subscription)\b/iu;

function stepsOf(guide: string): string[] {
  return guide.match(/^## .+$/gmu) ?? [];
}

describe("setupGuides", () => {
  it("has no price, checkout or payment during the beta", () => {
    expect(setupGuides.beta).not.toMatch(ABOUT_PAYING);
    expect(setupGuides.paid).toMatch(ABOUT_PAYING);
  });

  it("numbers the same steps in both stages, and ends the beta at the first leads", () => {
    const steps = stepsOf(setupGuides.paid);

    expect(stepsOf(setupGuides.beta)).toEqual(
      steps.filter((step) => step !== "## 7. Hand over the checkout link"),
    );
    expect(steps).toContain("## 7. Hand over the checkout link");
  });
});
