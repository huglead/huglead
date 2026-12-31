import { describe, expect, it } from "vitest";
import { waitBetween, waitFixed, waitNothing, waitText } from "../../src/sequence/waits.js";

describe("waitText", () => {
  it.each([
    [waitNothing(), "Right away"],
    [waitFixed(1), "1 day"],
    [waitFixed(3, "hours"), "3 hours"],
    [waitFixed(1, "minutes"), "1 minute"],
    [waitBetween(1, 2), "1–2 days"],
  ])("shows %o as %s", (wait, text) => {
    expect(waitText(wait)).toBe(text);
  });

  it("keeps two different ends ready for a random time, even at the longest one", () => {
    expect(waitFixed(60)).toEqual({ kind: "fixed", max: 60, min: 59, n: 60, unit: "days" });
  });
});
