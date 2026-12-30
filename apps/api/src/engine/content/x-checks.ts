import { contentLimits } from "@huglead/shared/constants";
import { xPostLength } from "@huglead/shared/utils";
import { type PostProblem, problemsNamed } from "./post-checks.js";
import { plainMarked, type PostText, wordsAt } from "./post-text.js";

const { MAX_X_POST_LENGTH } = contentLimits;
const MAX_FIGURES = 4;

const FIGURE = /\d[\d.,:]*\d|\d/g;
const NEWS_LABEL = /^(?:breaking|just in|news|new|update|according to)\b\s*[:!]?\s/i;
const PUSHES =
  /\b(?:what do you think|what's your take|sound familiar|who else|am i wrong|how about you|let us know|tell us)\b|\bhere's (?:why|how|what)\b|you won't believe|\ba thread\b|\bread on\b/i;
const NOT_THIS_BUT_THAT =
  /\b(?:that|this|it)(?:'s| is| was) (?:not|never)\b[^.!?\n]{1,50}[.,]\s+(?:that|this|it)(?:'s| is| was)\b|\b(?:isn't|wasn't|is not|was not|was never)\b[^.!?\n]{1,50}[.,]\s+(?:(?:that|this|it)(?:'s| is| was)\b|[^.!?\n]{1,50}\b(?:is|was)\.)/i;

const problems = problemsNamed({
  crowded: "The post had too many figures. Keep the one that matters",
  not_this_but_that: "The post said what something is not before saying what it is",
  opener:
    "The post opened with the publisher or a news label. Open with the fact, the quote or our view",
  pushes: "The post pushed for replies or clicks with a stock line, which X marks and ranks lower",
  semicolon: "The post had a semicolon",
  too_long: `The post is too long. X's count must be at most ${String(MAX_X_POST_LENGTH)}, so cut a sentence. It was`,
});

export function xProblems(written: PostText): PostProblem[] {
  const text = plainMarked(written);
  const { opensWithName, post, unnamed } = text;
  const length = xPostLength(written.post);
  const figures = new Set(unnamed.match(FIGURE));

  return [
    ...problems.at("too_long", length > MAX_X_POST_LENGTH ? [String(length)] : []),
    ...problems.when(opensWithName || NEWS_LABEL.test(post), "opener"),
    ...problems.when(unnamed.includes(";"), "semicolon"),
    ...problems.at("pushes", [wordsAt(PUSHES, text)]),
    ...problems.at("not_this_but_that", [wordsAt(NOT_THIS_BUT_THAT, text)]),
    ...problems.when(figures.size > MAX_FIGURES, "crowded"),
  ];
}
