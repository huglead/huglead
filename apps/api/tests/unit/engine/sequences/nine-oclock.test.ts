import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromNineOClock } from "../../../../src/engine/sequences/nine-oclock.js";

const ZONES = ["America/New_York", "Asia/Kolkata", "Europe/Berlin", "Pacific/Auckland", "UTC"];

function from(at: string, timeZone: string): string {
  return new Date(fromNineOClock(Date.parse(at), timeZone)).toISOString();
}

function hourIn(at: number, timeZone: string): number {
  const text = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone });
  return Number(text.format(at));
}

describe("fromNineOClock", () => {
  it.each([
    ["at night", "2026-12-28T03:20:07.000Z", "Europe/Berlin", "2026-12-28T08:00:00.000Z"],
    ["during the day", "2026-12-28T13:20:07.000Z", "Europe/Berlin", "2026-12-28T13:20:07.000Z"],
    ["at nine", "2026-12-28T08:00:00.000Z", "Europe/Berlin", "2026-12-28T08:00:00.000Z"],
    ["far away", "2026-12-28T13:20:07.000Z", "America/New_York", "2026-12-28T14:00:00.000Z"],
    [
      "before the clocks go forward",
      "2027-03-28T00:30:00.000Z",
      "Europe/Berlin",
      "2027-03-28T07:00:00.000Z",
    ],
    [
      "before the clocks go back",
      "2026-10-25T00:30:00.000Z",
      "Europe/Berlin",
      "2026-10-25T08:00:00.000Z",
    ],
  ])("waits for nine in the morning, %s", (_when, at, timeZone, expected) => {
    expect(from(at, timeZone)).toBe(expected);
  });

  it("is never early, never before nine and never more than nine hours and one away", () => {
    const start = Date.parse("2026-01-01T00:00:00.000Z");

    fc.assert(
      fc.property(
        fc.integer({ max: 2 * 365 * 24 * 60, min: 0 }),
        fc.constantFrom(...ZONES),
        (minutes, timeZone) => {
          const at = start + minutes * time.ONE_MINUTE;
          const shown = fromNineOClock(at, timeZone);

          expect(shown).toBeGreaterThanOrEqual(at);
          expect(hourIn(shown, timeZone)).toBeGreaterThanOrEqual(9);
          expect(shown - at).toBeLessThanOrEqual(10 * time.ONE_HOUR);
        },
      ),
    );
  });
});
