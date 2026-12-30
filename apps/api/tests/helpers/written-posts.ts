import type { WrittenNetwork } from "@huglead/shared/constants";
import type { WrittenPost } from "../../src/engine/content/post-checks.js";
import type { StorySource } from "../../src/engine/content/post-guides.js";

export const CLOCK_ARTICLE =
  "A village has voted to keep its church clock 4 minutes wrong. It has run fast since a repair " +
  "in 1957, and last week an engineer offered to put it right for nothing. The parish said no by " +
  "112 votes to nine. “It’s the rest of the country that’s late,” said the verger, Tom Askew. " +
  "The repair would have cost 3,500 euros, half of what the roof took last year.";

export const CLOCK_STORY: StorySource = {
  offer: "30 days free, then $79 a month",
  previousPosts: [],
  publisher: "The Fen Gazette",
  text: CLOCK_ARTICLE,
  title: "Village keeps its clock wrong",
};

export const CLOCK_POSTS: Readonly<Record<WrittenNetwork, string>> = {
  linkedin:
    "A parish looked at a free repair for its church clock and turned it down.\n\n" +
    "The hands have been 4 minutes ahead since 1957, The Fen Gazette says, and 112 people wanted " +
    "them to stay there. Nobody in the village misses a bus because of it.\n\n" +
    "We like that. Everyone agreeing on a time probably matters more than the time being right.",
  x:
    "A parish turned down a free repair for a clock that is 4 minutes fast, says The Fen Gazette. " +
    "Everybody being wrong together works better than we expected.",
};

export const CLOCK_FACT = {
  claim: "The clock runs fast.",
  quote: "It has run fast since a repair in 1957",
};

export function answerWith(
  network: WrittenNetwork,
  changes: Partial<WrittenPost> = {},
): WrittenPost {
  return { facts: [CLOCK_FACT], post: CLOCK_POSTS[network], ...changes };
}
