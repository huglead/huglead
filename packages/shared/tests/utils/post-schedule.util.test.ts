import { describe, expect, it } from "vitest";
import { time } from "../../src/constants/index.js";
import { canPostAt } from "../../src/utils/post-schedule.util.js";

const NOW = new Date("2027-01-12T09:00:00.000Z");
const at = (ahead: number) => new Date(NOW.getTime() + ahead);

describe("canPostAt", () => {
  it.each([
    { ahead: -1, isPossible: false, name: "a time in the past" },
    { ahead: 0, isPossible: false, name: "this very moment" },
    { ahead: 1, isPossible: true, name: "the next moment" },
    { ahead: time.ONE_YEAR, isPossible: true, name: "a year from now" },
    { ahead: time.ONE_YEAR + 1, isPossible: false, name: "more than a year from now" },
  ])("answers $isPossible for $name", ({ ahead, isPossible }) => {
    expect(canPostAt(at(ahead), NOW)).toBe(isPossible);
  });

  it("refuses a date that is none", () => {
    expect(canPostAt(new Date(Number.NaN), NOW)).toBe(false);
  });
});
