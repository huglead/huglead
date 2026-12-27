import { describe, expect, it } from "vitest";
import { aiScoreLabel, aiScoreLevel } from "../../src/lib/ai-score";

describe("aiScoreLevel", () => {
  it.each([
    [0, "1"],
    [62, "1"],
    [79, "1"],
    [80, "2"],
    [89, "2"],
    [90, "3"],
    [100, "3"],
  ])("shows a score of %i as %s flames", (score, level) => {
    expect(aiScoreLevel(score)).toBe(level);
  });
});

describe("aiScoreLabel", () => {
  it("says the flames in words", () => {
    expect(aiScoreLabel("1")).toBe("AI score 1 of 3, possible fit");
    expect(aiScoreLabel("2")).toBe("AI score 2 of 3, good fit");
    expect(aiScoreLabel("3")).toBe("AI score 3 of 3, strong fit");
  });
});
