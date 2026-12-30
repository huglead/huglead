import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calendarDays,
  calendarOf,
  clockTime,
  dayAndTime,
  dayAndTimeWithin,
  longDayName,
  monthName,
  monthOf,
  monthTitle,
  weekdayName,
} from "../../src/lib/content-calendar";
import { postSummary } from "../support/content-fixture";

const NOW = new Date(2027, 0, 12, 8, 10);

function postAt(id: string, at: Date, status: ContentPostSummaryDto["status"] = "out") {
  return postSummary(id, { scheduledAt: at.toISOString(), status });
}

describe("the days of a month", () => {
  it("start on Monday, and hold the posts of each day in order", () => {
    const evening = postAt("evening", new Date(2027, 0, 12, 23, 59));
    const morning = postAt("morning", new Date(2027, 0, 12, 0, 0));
    const draft = postAt("draft", new Date(2027, 0, 12, 10), "draft");
    const days = calendarDays(monthOf(NOW), NOW, [evening, draft, morning]);

    expect(days).toHaveLength(35);
    expect(days[0]).toEqual({
      date: new Date(2026, 11, 28),
      isInMonth: false,
      isPast: true,
      isToday: false,
      posts: [],
    });
    expect(days.filter(({ isToday }) => isToday)).toEqual([
      {
        date: new Date(2027, 0, 12),
        isInMonth: true,
        isPast: false,
        isToday: true,
        posts: [morning, evening],
      },
    ]);
  });

  it("are whole weeks with every post of the month on its own day", () => {
    const date = fc.date({
      max: new Date(2030, 0, 1),
      min: new Date(2020, 0, 1),
      noInvalidDate: true,
    });

    fc.assert(
      fc.property(date, fc.array(date), (shown, times) => {
        const first = monthOf(shown);
        const posts = times.map((at, index) => postAt(String(index), at));
        const days = calendarDays(first, NOW, posts);
        const inMonth = days.filter(({ isInMonth }) => isInMonth);
        const shownIds = inMonth.flatMap((day) => day.posts.map(({ id }) => id));

        expect(days.length % 7).toBe(0);
        expect(days[0]?.date.getDay()).toBe(1);
        expect(inMonth.map((day) => day.date.getDate())).toEqual(inMonth.map((_, at) => at + 1));
        expect(shownIds.toSorted()).toEqual(
          posts
            .filter(({ scheduledAt }) => +monthOf(new Date(scheduledAt)) === +first)
            .map(({ id }) => id)
            .toSorted(),
        );
      }),
    );
  });
});

describe("calendarOf", () => {
  it("puts the oldest first and leaves the drafts out", () => {
    const posts = [
      postAt("later", new Date(2027, 0, 2)),
      postAt("draft", new Date(2027, 0, 1), "draft"),
      postAt("sooner", new Date(2027, 0, 1), "scheduled"),
    ];

    expect(calendarOf(posts).map(({ id }) => id)).toEqual(["sooner", "later"]);
  });
});

describe("the words for a time", () => {
  it.each([
    [new Date(2027, 0, 11, 23, 5), "Yesterday, 11:05 pm", "yesterday, 11:05 pm"],
    [new Date(2027, 0, 12, 0, 0), "Today, 12:00 am", "today, 12:00 am"],
    [new Date(2027, 0, 13, 10, 0), "Tomorrow, 10:00 am", "tomorrow, 10:00 am"],
    [new Date(2027, 0, 19, 12, 30), "Tue, Jan 19, 12:30 pm", "Tue, Jan 19, 12:30 pm"],
    [new Date(2026, 11, 1, 9, 0), "Tue, Dec 1, 2026, 9:00 am", "Tue, Dec 1, 2026, 9:00 am"],
  ])("are right for %s", (date, alone, within) => {
    expect(dayAndTime(date, NOW)).toBe(alone);
    expect(dayAndTimeWithin(date, NOW)).toBe(within);
  });

  it("name the month, the weekday and the hour", () => {
    expect(monthTitle(monthOf(NOW, -1))).toBe("December 2026");
    expect(monthName(monthOf(NOW, 1))).toBe("February");
    expect(weekdayName(NOW)).toBe("Tue");
    expect(longDayName(NOW)).toBe("Tuesday, January 12");
    expect(clockTime(NOW)).toBe("8:10 am");
  });
});

describe("one post, seen from two places", () => {
  const AT = new Date("2027-01-20T15:00:00.000Z");
  const EARLIER = new Date("2027-01-12T09:00:00.000Z");

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ["America/New_York", "Wed, Jan 20, 10:00 am", 20],
    ["Asia/Kathmandu", "Wed, Jan 20, 8:45 pm", 20],
    ["Asia/Tokyo", "Thu, Jan 21, 12:00 am", 21],
  ])("is at its local time in %s", async (zone, words, date) => {
    vi.stubEnv("TZ", zone);
    vi.resetModules();
    const calendar = await import("../../src/lib/content-calendar");
    const post = postAt("a", AT, "scheduled");
    const days = calendar.calendarDays(calendar.monthOf(AT), EARLIER, [post]);

    expect(calendar.dayAndTime(new Date(post.scheduledAt), EARLIER)).toBe(words);
    expect(days.filter(({ posts }) => posts.length > 0).map((day) => day.date.getDate())).toEqual([
      date,
    ]);
  });
});
