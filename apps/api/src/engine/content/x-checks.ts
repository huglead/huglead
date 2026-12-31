import { contentLimits } from "@huglead/shared/constants";
import { xPostLength } from "@huglead/shared/utils";
import { type PostProblem, problemsNamed } from "./post-checks.js";
import { plainMarked, type PostText, wordsAt } from "./post-text.js";

const { MAX_X_POST_LENGTH } = contentLimits;
const MAX_FIGURES = 4;

const FIGURE = /\d[\d.,:]*\d|\d/g;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
const NEWS_LABEL = /^(?:breaking|just in|news|new|update|according to)\b\s*[:!]?\s/i;
const PUSHES =
  /\b(?:what do you think|what's your take|sound familiar|what would you add|who else|am i wrong|how about you|let us know|tell us)\b|\bhere's (?:why|how|what)\b|you won't believe|\ba thread\b|\bread on\b/i;

const problems = problemsNamed({
  crowded: "The post had too many figures. Keep the one that matters",
  emoji: "The post had an emoji",
  opener: "The post opened with a news label. Open with the fact, the quote or our view",
  pushes: "The post pushed for replies or clicks with a stock line, which X marks and ranks lower",
  semicolon: "The post had a semicolon",
  too_long: `The post is too long. X's count must be at most ${String(MAX_X_POST_LENGTH)}, so cut a sentence. It was`,
});

export function xProblems(written: PostText): PostProblem[] {
  const text = plainMarked(written);
  const { post, unnamed } = text;
  const length = xPostLength(written.post);
  const figures = new Set(unnamed.match(FIGURE));

  return [
    ...problems.at("too_long", length > MAX_X_POST_LENGTH ? [String(length)] : []),
    ...problems.when(NEWS_LABEL.test(post), "opener"),
    ...problems.when(PICTOGRAPH.test(unnamed), "emoji"),
    ...problems.when(unnamed.includes(";"), "semicolon"),
    ...problems.at("pushes", [wordsAt(PUSHES, text)]),
    ...problems.when(figures.size > MAX_FIGURES, "crowded"),
  ];
}
