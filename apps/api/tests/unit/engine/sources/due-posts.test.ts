import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { POST_MIN_AGE_MS, turnsOf } from "../../../../src/engine/sources/due-posts.js";
import { CompetitorPostSchema } from "../../../../src/engine/sources/linkedin-engager.js";

const AT = new Date("2026-12-24T12:00:00.000Z").getTime();

function post(ageMs: number, repostedBy?: object) {
  return CompetitorPostSchema.parse({
    id: String(ageMs),
    linkedinUrl: "https://www.linkedin.com/posts/71",
    author: { name: "Jane Doe" },
    postedAt: { timestamp: AT - ageMs },
    repostedBy,
  });
}

describe("which posts are due", () => {
  it("reads posts of two to seven days, once, and no repost", () => {
    const [two, seven] = [2 * time.ONE_DAY, time.ONE_WEEK];
    const posts = [post(two - 1), post(two), post(seven), post(seven + 1), post(two, {})];

    expect(turnsOf(posts, { at: AT, readUpTo: null })).toEqual({
      due: [posts[1], posts[2]],
      reposted: [posts[4]],
      too_new: [posts[0]],
      too_old: [posts[3]],
    });
    expect(turnsOf(posts, { at: AT, readUpTo: new Date(AT - seven) })).toMatchObject({
      due: [posts[1]],
      read_before: [posts[2]],
    });
  });

  it("reads a post exactly once, when no two reads are more than five days apart", () => {
    const wait = fc.integer({ min: time.ONE_HOUR, max: 5 * time.ONE_DAY });

    fc.assert(
      fc.property(fc.array(wait, { maxLength: 20 }), fc.nat(48), (waits, hoursLater) => {
        const published = post(-hoursLater * time.ONE_HOUR);
        const reads = [...waits, time.ONE_DAY, 5 * time.ONE_DAY, 5 * time.ONE_DAY].reduce(
          (times, waitMs) => [...times, (times.at(-1) ?? 0) + waitMs],
          [AT],
        );
        const due = reads.flatMap((at, index) => {
          const before = reads[index - 1];
          const readUpTo = before === undefined ? null : new Date(before - POST_MIN_AGE_MS);
          return turnsOf([published], { at, readUpTo }).due ?? [];
        });

        expect(due).toEqual([published]);
      }),
    );
  });
});
