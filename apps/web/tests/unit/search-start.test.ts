import { describe, expect, it } from "vitest";
import { searchStartProblem } from "../../src/lib/search-start";

describe("searchStartProblem", () => {
  it.each([
    [
      "lead_limit_reached",
      "This account has reached its limit of 500 people checked, so Huglead can't look for more right now.",
    ],
    [
      "limit_reached",
      "We can't start another search for you right now. If that seems wrong, write to support@huglead.com.",
    ],
    ["not_allowed", "Your search didn't start. Try again."],
    ["not_ready", "Huglead is still reading your website. Try again in a minute."],
  ] as const)("says what to do when the start is refused as %s", (reason, problem) => {
    expect(searchStartProblem({ reason, status: "refused" })).toBe(problem);
  });

  it("has nothing to say about a search that started", () => {
    expect(searchStartProblem({ status: "started" })).toBeNull();
  });
});
