import { time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import { dayText, exactTimeText, timeLeftText, untilText } from "../../src/lib/sequence-times";

const NOW = new Date(2026, 11, 30, 10, 0, 0).getTime();
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();

describe("untilText", () => {
  it.each([
    [-time.ONE_DAY, "Now"],
    [999, "Now"],
    [time.ONE_SECOND, "In 1 second"],
    [9 * time.ONE_SECOND + 1, "In 10 seconds"],
    [time.ONE_MINUTE - 1, "In 1 minute"],
    [20 * time.ONE_MINUTE, "In 20 minutes"],
    [time.ONE_HOUR - 1, "In 1 hour"],
    [6 * time.ONE_HOUR, "In 6 hours"],
  ])("says for %i ms: %s", (distance, text) => {
    expect(untilText(NOW + distance, NOW)).toBe(text);
  });

  it("counts days by the calendar, and a night by its hours", () => {
    expect(untilText(at(30, 23), NOW)).toBe("In 13 hours");
    expect(untilText(at(31, 9), NOW)).toBe("Tomorrow");
    expect(untilText(at(31, 23, 59), NOW)).toBe("Tomorrow");
    expect(untilText(at(32, 0, 1), NOW)).toBe("In 2 days");
    expect(untilText(at(31, 4), at(30, 22))).toBe("In 6 hours");
  });
});

describe("timeLeftText", () => {
  it.each([
    [-time.ONE_DAY, "1 minute left"],
    [0, "1 minute left"],
    [25 * time.ONE_MINUTE, "25 minutes left"],
    [time.ONE_HOUR - 1, "1 hour left"],
    [16 * time.ONE_HOUR, "16 hours left"],
    [time.ONE_DAY - 1, "1 day left"],
    [4 * time.ONE_DAY, "4 days left"],
  ])("says for %i ms: %s", (distance, text) => {
    expect(timeLeftText(NOW + distance, NOW)).toBe(text);
  });
});

describe("dayText", () => {
  it("leaves the year out also in January, until it could be another one", () => {
    const december = new Date(2026, 11, 20, 12).toISOString();

    expect(dayText(december, at(30, 10))).toBe("Dec 20");
    expect(dayText(december, new Date(2027, 0, 1).getTime())).toBe("Dec 20");
    expect(dayText(december, new Date(2027, 11, 1).getTime())).toBe("Dec 20, 2026");
  });
});

describe("exactTimeText", () => {
  it("is to the second within the next hour, and to the minute before and after it", () => {
    expect(exactTimeText(NOW + 65 * time.ONE_SECOND, NOW)).toBe("Dec 30, 2026, 10:01:05 AM");
    expect(exactTimeText(NOW + time.ONE_HOUR, NOW)).toBe("Dec 30, 2026, 11:00 AM");
    expect(exactTimeText(NOW - time.ONE_MINUTE, NOW)).toBe("Dec 30, 2026, 9:59 AM");
  });
});
