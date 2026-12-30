import { time } from "@huglead/shared/constants";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { canPostAt } from "@huglead/shared/utils";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  busyDays,
  dayKey,
  isDayOpen,
  nextFreeTime,
  onDay,
  timeOfPost,
  timesOn,
} from "../../src/lib/post-times";
import { postSummary } from "../support/content-fixture";

const NOW = new Date(2027, 0, 12, 8, 10);
const TOMORROW = new Date(2027, 0, 13, 10);

function postAt(at: Date, status: ContentPostSummaryDto["status"] = "scheduled", id = "other") {
  return postSummary(id, { scheduledAt: at.toISOString(), status });
}

function hoursIn(zone: string): (date: Date) => string {
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  });

  return (date) => clock.format(date);
}

const clocks = new Map(Intl.supportedValuesOf("timeZone").map((zone) => [zone, hoursIn(zone)]));

const zones = fc.constantFrom(...clocks.keys());

const moments = fc.date({
  max: new Date("2032-01-01T00:00:00Z"),
  min: new Date("2011-12-01T00:00:00Z"),
  noInvalidDate: true,
});

const calendars = fc.array(
  fc.record({
    hours: fc.integer({ max: 288, min: -48 }),
    status: fc.constantFrom("draft", "out", "scheduled"),
  }),
  { maxLength: 20 },
);

type Booking = typeof calendars extends fc.Arbitrary<infer T> ? T : never;

function daily(count: number): Booking {
  return Array.from({ length: count }, (_, index) => ({
    hours: 24 * (index + 1),
    status: "scheduled" as const,
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the suggested time", () => {
  it.each<[string, Date, ContentPostSummaryDto[] | undefined]>([
    ["tomorrow", TOMORROW, undefined],
    ["tomorrow, whatever the drafts say", TOMORROW, [postAt(TOMORROW, "draft")]],
    [
      "the first day after the taken ones",
      new Date(2027, 0, 15, 10),
      [postAt(new Date(2027, 0, 13, 23, 30)), postAt(new Date(2027, 0, 14, 0, 0), "out")],
    ],
    ["a gap between two days", new Date(2027, 0, 13, 10), [postAt(new Date(2027, 0, 14, 10))]],
  ])("is 10:00 on %s", (_name, time, posts) => {
    expect(nextFreeTime(NOW, posts)).toEqual(time);
  });

  it("is 10:00 on the next day without a post, for any time zone, day and calendar", () => {
    fc.assert(
      fc.property(zones, moments, calendars, (zone, now, calendar) => {
        vi.stubEnv("TZ", zone);
        const posts = calendar.map(({ hours, status }) =>
          postAt(new Date(now.getTime() + hours * time.ONE_HOUR), status),
        );
        const taken = new Set(
          posts
            .filter(({ status }) => status !== "draft")
            .map(({ scheduledAt }) => new Date(scheduledAt).toDateString()),
        );
        const suggested = nextFreeTime(now, posts);
        const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);

        while (noon.toDateString() !== suggested.toDateString() && noon < suggested) {
          expect(taken).toContain(noon.toDateString());
          noon.setDate(noon.getDate() + 1);
        }

        expect(clocks.get(zone)?.(suggested)).toBe("10:00");
        expect(suggested.getTime()).toBeGreaterThan(now.getTime());
        expect(suggested.toDateString()).not.toBe(now.toDateString());
        expect(taken).not.toContain(suggested.toDateString());
      }),
      {
        examples: [
          ["Pacific/Apia", new Date("2011-12-30T05:00:00Z"), []],
          ["Pacific/Apia", new Date("2011-12-29T05:00:00Z"), daily(2)],
          ["America/New_York", new Date("2027-03-13T15:00:00Z"), daily(3)],
          ["America/New_York", new Date("2027-11-06T03:59:00Z"), daily(1)],
          ["Africa/Cairo", new Date("2027-04-29T10:00:00Z"), daily(2)],
          ["America/Havana", new Date("2027-03-14T04:30:00Z"), []],
          ["Australia/Lord_Howe", new Date("2027-10-02T12:00:00Z"), daily(1)],
        ],
        numRuns: 1000,
      },
    );
  });
});

describe("the time a post shows", () => {
  const draft = postAt(new Date(2027, 0, 20, 14), "draft", "a");
  const taken = postAt(new Date(2027, 0, 20, 9));
  const picked = new Date(2027, 0, 20, 18, 30);

  it.each<[string, Date, Parameters<typeof timeOfPost>]>([
    [
      "its own while that day is free",
      new Date(2027, 0, 20, 14),
      [draft, { now: NOW, picked: undefined, posts: [draft] }],
    ],
    [
      "the next free one when the day is taken",
      TOMORROW,
      [draft, { now: NOW, picked: undefined, posts: [draft, taken] }],
    ],
    [
      "the next free one when it has passed",
      new Date(2027, 1, 2, 10),
      [draft, { now: new Date(2027, 1, 1), picked: undefined, posts: undefined }],
    ],
    [
      "the one somebody picked, on a taken day too",
      picked,
      [draft, { now: NOW, picked, posts: [draft, taken] }],
    ],
    [
      "not a picked one that has passed",
      new Date(2027, 1, 2, 10),
      [draft, { now: new Date(2027, 1, 1), picked, posts: [draft] }],
    ],
    [
      "the one it is scheduled for, even while it waits",
      new Date(2027, 0, 12, 8),
      [
        postAt(new Date(2027, 0, 12, 8), "scheduled", "a"),
        { now: NOW, picked, posts: [draft, taken] },
      ],
    ],
  ])("is %s", (_case, time, input) => {
    expect(timeOfPost(...input)).toEqual(time);
  });
});

describe("the days and times to pick from", () => {
  it("are every half hour from 6:00 to 22:00", () => {
    const times = timesOn(NOW);

    expect(times).toHaveLength(33);
    expect(times[0]).toEqual(new Date(2027, 0, 12, 6));
    expect(times[1]).toEqual(new Date(2027, 0, 12, 6, 30));
    expect(times.at(-1)).toEqual(new Date(2027, 0, 12, 22));
  });

  it("keep the local clock on the day the clocks change", () => {
    vi.stubEnv("TZ", "America/New_York");
    const clock = clocks.get("America/New_York");

    for (const day of [new Date(2027, 2, 14), new Date(2027, 10, 7)]) {
      const times = timesOn(day);
      expect(times).toHaveLength(33);
      expect(clock?.(times[0] ?? day)).toBe("06:00");
      expect(clock?.(times.at(-1) ?? day)).toBe("22:00");
    }
  });

  it("leave out the times a clock change skips", () => {
    vi.stubEnv("TZ", "Africa/Khartoum");
    const clock = clocks.get("Africa/Khartoum");
    const times = timesOn(new Date(2000, 0, 15)).map((time) => clock?.(time));

    expect(times).toHaveLength(31);
    expect(times.slice(11, 13)).toEqual(["11:30", "13:00"]);
  });

  it("are off once they have passed, and more than a year ahead", () => {
    const evening = new Date(2027, 0, 12, 22);

    expect(isDayOpen(new Date(2027, 0, 11), NOW)).toBe(false);
    expect(isDayOpen(NOW, NOW)).toBe(true);
    expect(isDayOpen(NOW, evening)).toBe(false);
    expect(isDayOpen(new Date(2028, 0, 12), NOW)).toBe(true);
    expect(isDayOpen(new Date(2028, 0, 13), NOW)).toBe(false);
  });

  it("keep the hour on another day, or take the first one that is left", () => {
    const at = new Date(2027, 0, 20, 7);

    expect(onDay(new Date(2027, 0, 21), at, NOW)).toEqual(new Date(2027, 0, 21, 7));
    expect(onDay(NOW, at, NOW)).toEqual(new Date(2027, 0, 12, 8, 30));
    expect(onDay(new Date(2027, 0, 11), at, NOW)).toEqual(new Date(2027, 0, 11, 7));
  });

  it("are always ones the API takes, on the day that was picked", () => {
    const inFuture = moments.filter((now) => now.getFullYear() > 2025);

    fc.assert(
      fc.property(
        zones,
        inFuture,
        inFuture,
        fc.integer({ max: 367, min: 0 }),
        (zone, now, at, ahead) => {
          vi.stubEnv("TZ", zone);
          const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
          const times = timesOn(day);

          expect(new Set(times.map(Number)).size).toBe(times.length);
          expect(times.every((time) => dayKey(time) === dayKey(day))).toBe(true);
          expect(times.every((time) => /^\d\d:[03]0$/.test(clocks.get(zone)?.(time) ?? ""))).toBe(
            true,
          );

          if (isDayOpen(day, now)) {
            const time = onDay(day, at, now);
            expect(canPostAt(time, now)).toBe(true);
            expect(dayKey(time)).toBe(dayKey(day));
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("busyDays", () => {
  it("are the days of the other posts on the calendar", () => {
    const posts = [
      postAt(TOMORROW, "scheduled", "a"),
      postAt(NOW, "out", "b"),
      postAt(new Date(2027, 0, 20), "draft", "c"),
    ];

    expect([...busyDays(posts)]).toEqual([dayKey(NOW), dayKey(TOMORROW)]);
    expect([...busyDays(posts, "a")]).toEqual([dayKey(NOW)]);
  });
});
