import { time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import { isThrowaway, type PostAuthor } from "../../../../src/engine/targeting/throwaway.js";

type Account = NonNullable<PostAuthor["person"]>;

const POSTED_AT = new Date("2026-03-01T12:00:00.000Z");
const THIRTY_DAYS_BEFORE = new Date("2026-01-30T12:00:00.000Z");

function authorOf(account: Partial<Account>, postedAt = POSTED_AT): PostAuthor {
  return {
    person: { redditJoinedAt: null, redditKarma: null, redditSuspended: null, ...account },
    topSignal: { postedAt },
  };
}

function joinedBefore(ms: number): Date {
  return new Date(POSTED_AT.getTime() - ms);
}

describe("isThrowaway", () => {
  it.each<{ account: Partial<Account>; expected: boolean; what: string }>([
    {
      what: "9 karma and exactly 30 days",
      account: { redditJoinedAt: THIRTY_DAYS_BEFORE, redditKarma: 9 },
      expected: true,
    },
    {
      what: "9 karma and a moment over 30 days",
      account: { redditJoinedAt: joinedBefore(time.THIRTY_DAYS + 1), redditKarma: 9 },
      expected: false,
    },
    {
      what: "10 karma and one day",
      account: { redditJoinedAt: joinedBefore(time.ONE_DAY), redditKarma: 10 },
      expected: false,
    },
    {
      what: "negative karma and one day",
      account: { redditJoinedAt: joinedBefore(time.ONE_DAY), redditKarma: -20 },
      expected: true,
    },
    {
      what: "unknown karma and one day",
      account: { redditJoinedAt: joinedBefore(time.ONE_DAY) },
      expected: false,
    },
    { what: "no karma and an unknown age", account: { redditKarma: 0 }, expected: false },
    { what: "nothing known about it", account: {}, expected: false },
    {
      what: "a lot of karma and years, but suspended",
      account: {
        redditJoinedAt: joinedBefore(time.ONE_YEAR),
        redditKarma: 5000,
        redditSuspended: true,
      },
      expected: true,
    },
    {
      what: "nothing known but that it is suspended",
      account: { redditSuspended: true },
      expected: true,
    },
  ])("answers $expected for an account with $what", ({ account, expected }) => {
    expect(isThrowaway(authorOf({ redditSuspended: false, ...account }))).toBe(expected);
  });

  it("goes by the age at the post, however old the account is by now", () => {
    const account = { redditJoinedAt: THIRTY_DAYS_BEFORE, redditKarma: 1 };
    const nextDay = new Date(POSTED_AT.getTime() + time.ONE_DAY);

    expect(isThrowaway(authorOf(account))).toBe(true);
    expect(isThrowaway(authorOf(account, nextDay))).toBe(false);
  });

  it("keeps a lead without a profile, or whose post is gone", () => {
    const { person } = authorOf({ redditJoinedAt: THIRTY_DAYS_BEFORE, redditKarma: 1 });

    expect(isThrowaway({ person: null, topSignal: { postedAt: POSTED_AT } })).toBe(false);
    expect(isThrowaway({ person, topSignal: null })).toBe(false);
  });
});
