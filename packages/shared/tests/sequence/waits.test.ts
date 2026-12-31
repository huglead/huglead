import { SequenceWaitSchema } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  longestWaits,
  waitBetween,
  waitFixed,
  waitInUnit,
  waitNothing,
  waitText,
} from "../../src/sequence/waits.js";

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

describe("waitInUnit", () => {
  const { unit: anyUnit } = SequenceWaitSchema.shape;
  const unit = fc.constantFrom(...anyUnit.options);

  it("keeps the numbers as far as they go, and two different ends", () => {
    fc.assert(
      fc.property(unit, unit, fc.nat(), fc.nat(), (from, to, first, second) => {
        const longest = longestWaits[from];
        const min = 1 + (first % (longest - 1));
        const max = min + 1 + (second % (longest - min));
        const wait = waitInUnit(waitBetween(min, max, from), to);

        expect(wait).toMatchObject({ kind: "random", unit: to });
        expect(wait.min).toBeGreaterThan(0);
        expect(wait.max).toBeGreaterThan(wait.min);
        expect(wait.max).toBeLessThanOrEqual(longestWaits[to]);
        expect(wait.n).toBe(Math.min(min, longestWaits[to]));
      }),
    );
  });
});
