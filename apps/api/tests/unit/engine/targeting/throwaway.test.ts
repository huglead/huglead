import { time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import {
  isReadTooEarly,
  isThrowaway,
  type PostAuthor,
  withProvenKarma,
} from "../../../../src/engine/targeting/throwaway.js";

type Account = NonNullable<PostAuthor["person"]>;

const POSTED_AT = new Date("2026-03-01T12:00:00.000Z");
const THIRTY_DAYS_BEFORE = new Date("2026-01-30T12:00:00.000Z");
const DAY_BEFORE = new Date("2026-02-28T12:00:00.000Z");
const DAY_AFTER = new Date("2026-03-02T12:00:00.000Z");
const NOTHING_KNOWN: Account = {
  redditJoinedAt: null,
  redditKarma: null,
  redditKarmaReadAt: DAY_AFTER,
  redditSuspended: null,
};

function authorOf(account: Partial<Account>, postedAt = POSTED_AT): PostAuthor {
  return {
    person: { ...NOTHING_KNOWN, ...account },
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

  it.each<{ expected: boolean; readAt: Date | null; what: string }>([
    { expected: true, readAt: POSTED_AT, what: "at the moment of the post" },
    { expected: false, readAt: joinedBefore(1), what: "a moment before the post" },
    { expected: false, readAt: null, what: "at an unknown time" },
  ])("answers $expected when the karma was read $what", ({ expected, readAt }) => {
    const account = { redditJoinedAt: THIRTY_DAYS_BEFORE, redditKarma: 1 };

    expect(isThrowaway(authorOf({ ...account, redditKarmaReadAt: readAt }))).toBe(expected);
  });

  it("keeps a lead without a profile, or whose post is gone", () => {
    const { person } = authorOf({ redditJoinedAt: THIRTY_DAYS_BEFORE, redditKarma: 1 });

    expect(isThrowaway({ person: null, topSignal: { postedAt: POSTED_AT } })).toBe(false);
    expect(isThrowaway({ person, topSignal: null })).toBe(false);
  });
});

describe("withProvenKarma", () => {
  const account = {
    ...NOTHING_KNOWN,
    redditJoinedAt: THIRTY_DAYS_BEFORE,
    redditKarma: 1,
    redditKarmaReadAt: DAY_BEFORE,
  };
  const proven = { postedAt: DAY_BEFORE };
  const unproven = { postedAt: POSTED_AT };

  it("counts the karma for a later post only when an earlier one proves it", () => {
    const answers = [[unproven], [unproven, proven]].map((posts) =>
      isThrowaway({ person: withProvenKarma(account, posts), topSignal: unproven }),
    );

    expect(answers).toEqual([false, true]);
  });

  it("still keeps a post from when the account was older", () => {
    const older = { postedAt: DAY_AFTER };
    const person = withProvenKarma(account, [proven, older]);

    expect(isThrowaway({ person, topSignal: older })).toBe(false);
  });
});

describe("isReadTooEarly", () => {
  const LITTLE_KARMA = {
    ...NOTHING_KNOWN,
    enrichedAt: DAY_BEFORE,
    redditJoinedAt: THIRTY_DAYS_BEFORE,
    redditKarma: 1,
    redditKarmaReadAt: DAY_BEFORE,
  };
  const POST = { postedAt: POSTED_AT };

  it.each<{
    account?: Partial<typeof LITTLE_KARMA> | Partial<Account>;
    expected: boolean;
    posts?: Array<typeof POST>;
    what: string;
  }>([
    { expected: true, what: "a post after the read" },
    {
      expected: true,
      posts: [{ postedAt: DAY_BEFORE }, POST],
      what: "a post after the read and one before it",
    },
    { expected: false, posts: [{ postedAt: DAY_BEFORE }], what: "a post before the read" },
    {
      expected: false,
      posts: [POST, { postedAt: DAY_AFTER }],
      what: "a post from when the account was older",
    },
    { account: { enrichedAt: POSTED_AT }, expected: false, what: "a later read without karma" },
    { account: { redditKarma: 10 }, expected: false, what: "enough karma" },
    { account: { redditSuspended: true }, expected: false, what: "a suspension" },
    { expected: false, posts: [], what: "no post" },
  ])("answers $expected for $what", ({ account, expected, posts = [POST] }) => {
    expect(isReadTooEarly({ ...LITTLE_KARMA, ...account }, posts)).toBe(expected);
  });
});
