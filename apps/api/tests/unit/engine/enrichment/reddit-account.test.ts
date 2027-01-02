import { describe, expect, it } from "vitest";
import {
  type AccountAnswer,
  joinedAtOf,
  karmaOf,
} from "../../../../src/engine/enrichment/reddit-account.js";
import { redditPage } from "../../../helpers/reddit-answers.js";

const NOTHING: AccountAnswer = {
  comment_karma: null,
  created_at: null,
  post_karma: null,
  total_karma: null,
};
const JOINED_ON = "2024-03-11T00:00:00.000Z";
const UNEXPECTED = { state: "unexpected", value: null };

describe("karmaOf", () => {
  it.each<{ answer: Partial<AccountAnswer>; expected: object; what: string }>([
    {
      answer: { comment_karma: 7, post_karma: 3 },
      expected: { state: "known", value: 10 },
      what: "both parts",
    },
    {
      answer: { comment_karma: -21, post_karma: 1 },
      expected: { state: "known", value: -20 },
      what: "parts below zero",
    },
    {
      answer: { comment_karma: 7, post_karma: 3, total_karma: 12 },
      expected: { state: "known", value: 12 },
      what: "a total of its own",
    },
    {
      answer: { comment_karma: 7, post_karma: 3, total_karma: "12" },
      expected: { state: "unexpected", value: 10 },
      what: "a total in another format",
    },
    {
      answer: { post_karma: 3 },
      expected: { state: "missing", value: null },
      what: "one part only",
    },
    {
      answer: { comment_karma: 2_000_000_000, post_karma: 2_000_000_000 },
      expected: UNEXPECTED,
      what: "more than can be stored",
    },
  ])("reads $what", ({ answer, expected }) => {
    expect(karmaOf({ ...NOTHING, ...answer }, null)).toEqual(expected);
  });

  it.each([
    ["29", 29],
    ["-20", -20],
    ["3,598", 3598],
    ["1,203,598", 1_203_598],
    ["4.7k", 4700],
    ["109k", 109_000],
    ["1.2m", 1_200_000],
  ])("reads %s on the page when the answer has none", (shown, value) => {
    expect(karmaOf(NOTHING, redditPage(shown, JOINED_ON))).toEqual({ state: "known", value });
  });

  it("goes by the answer before the rounded page", () => {
    const answer = { ...NOTHING, comment_karma: 4312, post_karma: 355 };

    expect(karmaOf(answer, redditPage("4.7k", JOINED_ON))).toEqual({ state: "known", value: 4667 });
  });

  it.each(["3.598", "3.5", "3,5", "3,5k", "3 598", "1,2345", "2.6kk", "a lot", ""])(
    "does not guess what '%s' on the page means",
    (shown) => {
      expect(karmaOf(NOTHING, redditPage(shown, JOINED_ON))).toEqual(UNEXPECTED);
    },
  );

  it("does not choose between two numbers on the page", () => {
    const page = redditPage("800", JOINED_ON) + redditPage("3", JOINED_ON);

    expect(karmaOf(NOTHING, page)).toEqual(UNEXPECTED);
  });

  it("finds none on a page without it", () => {
    expect(karmaOf(NOTHING, "<h1>Log in</h1>")).toEqual({ state: "missing", value: null });
  });
});

describe("joinedAtOf", () => {
  const page = redditPage("10", JOINED_ON);

  it.each<{ created: unknown; expected: object; shown: string | null; what: string }>([
    {
      created: "2024-03-11T17:42:08.000Z",
      expected: { state: "known", value: new Date("2024-03-11T17:42:08.000Z") },
      shown: page,
      what: "the moment in the answer",
    },
    {
      created: null,
      expected: { state: "known", value: new Date(JOINED_ON) },
      shown: page,
      what: "the day on the page when the answer has none",
    },
    {
      created: null,
      expected: { state: "missing", value: null },
      shown: null,
      what: "nothing without either",
    },
    {
      created: 1_580_702_706,
      expected: { state: "unexpected", value: new Date(JOINED_ON) },
      shown: page,
      what: "the page when the answer has another format",
    },
    {
      created: null,
      expected: UNEXPECTED,
      shown: redditPage("10", "last year"),
      what: "nothing from a page with another format",
    },
    {
      created: null,
      expected: UNEXPECTED,
      shown: page + redditPage("10", "2026-12-01T00:00:00.000Z"),
      what: "nothing from a page with two days",
    },
  ])("reads $what", ({ created, expected, shown }) => {
    expect(joinedAtOf({ ...NOTHING, created_at: created }, shown)).toEqual(expected);
  });
});
