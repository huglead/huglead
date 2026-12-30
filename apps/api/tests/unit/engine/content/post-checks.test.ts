import { describe, expect, it } from "vitest";
import type { WrittenPost } from "../../../../src/engine/content/post-checks.js";
import { postGuides, postProblems } from "../../../../src/engine/content/post-guides.js";
import { answerWith, CLOCK_POSTS, CLOCK_STORY as STORY } from "../../../helpers/written-posts.js";

const CREDIT = "says The Fen Gazette.";

function sentencesOf(
  network: "linkedin" | "x",
  changes: Partial<WrittenPost>,
  source: Partial<typeof STORY> = {},
): string[] {
  const problems = postProblems(network, answerWith(network, changes), { ...STORY, ...source });
  return problems.map(({ sentence }) => sentence);
}

function codesOf(network: "linkedin" | "x", post: string, source: Partial<typeof STORY> = {}) {
  return postProblems(network, { facts: [], post }, { ...STORY, ...source }).map(
    ({ code }) => code,
  );
}

describe("the checks of every network", () => {
  it.each(["linkedin", "x"] as const)("let a good %s post through", (network) => {
    expect(sentencesOf(network, {})).toEqual([]);
  });

  it("refuse a missing post for that alone", () => {
    expect(sentencesOf("x", { facts: [{ quote: "Not in the story" }], post: "" })).toEqual([
      "The post was missing.",
    ]);
  });

  it.each([
    ["link", "See ledger.example/clock"],
    ["link", "Thanks @parish"],
    ["hashtag", "Late again #clocks"],
    ["emoji", "Late again 🕰️"],
    ["dash", "Late again – and proud"],
    ["dash", "Late again—and proud"],
    ["begs", 'Comment "clock" below'],
    ["claimed_experience", "We’ve seen this before"],
    ["banned_phrase", "A real game changer"],
    ["number", "It took 13 years"],
    ["offer", "Try it, free for you"],
    ["invented_quote", "“Time is only a word,” they said"],
  ])("refuse a post for %s: %s", (code, sentence) => {
    expect(codesOf("x", `${sentence}, ${CREDIT}`)).toEqual([code]);
  });

  it("refuse a post that doesn't name the publisher, with or without its article", () => {
    expect(codesOf("x", "A parish turned down a free repair for its clock.")).toEqual([
      "no_credit",
    ]);
    expect(codesOf("x", "A parish turned down a free repair. (via Fen Gazette)")).toEqual([]);
  });

  it("name what was wrong in the words the writer reads", () => {
    const post = `Nothing beats 13 clocks: a game changer - ${CREDIT}`;

    expect(sentencesOf("x", { facts: [{ quote: "It ran slow" }], post })).toEqual([
      "The post joined two thoughts with a dash.",
      "The post used a worn-out phrase: game changer",
      "A quote in facts is not word for word from the story: It ran slow",
      "The post had a number that is not in the story: 13",
    ]);
  });

  it.each([
    ["spelled out in the story", "9 people wanted it fixed"],
    ["a share the story tells in a word", "The roof took 50 percent more"],
    ["with another thousands mark", "It would have cost 3.500 euros"],
    ["as a round decimal", "The hands run 4.0 minutes fast"],
    ["in front of a list", "1. The clock\n2. The vote"],
  ])("know a number %s", (_label, sentence) => {
    expect(codesOf("x", `${sentence}, ${CREDIT}`)).toEqual([]);
  });

  it("know a decimal comma and a rounded amount", () => {
    const text = "It lost 2.1 minutes and 9 million euros. Repairs took 6000 hours.";

    expect(codesOf("x", `It lost 2,1 minutes in 6 repairs, ${CREDIT}`, { text })).toEqual([]);
    expect(codesOf("x", `It lost 2,2 minutes, ${CREDIT}`, { text })).toEqual(["number"]);
  });

  it("refuse the company's own price, and let another one from the story pass", () => {
    const text = "The repair cost $79 and the roof $80.";

    expect(codesOf("x", `It cost $79, ${CREDIT}`, { text })).toEqual(["offer"]);
    expect(codesOf("x", `It cost $80, ${CREDIT}`, { text })).toEqual([]);
  });

  it("refuse ten words in a row from the story, but not nine, and not inside quotation marks", () => {
    const nine = "last week an engineer offered to put it right";
    const passage = `${nine} for`;
    const said = `“${nine} for nothing” is how it went, ${CREDIT}`;

    expect(sentencesOf("x", { post: `So ${nine} today, ${CREDIT}` })).toEqual([]);
    expect(sentencesOf("x", { post: said })).toEqual([]);
    expect(sentencesOf("x", { post: `So ${passage} them, ${CREDIT}` })).toEqual([
      `The post repeated 10 or more words in a row from the story outside quotation marks: "${passage}"`,
    ]);
  });

  it("refuse a copied passage that has a word the post quotes further on", () => {
    const passage = "the repair would have cost 3,500 euros, half of what";

    expect(codesOf("x", `So ${passage} “half” buys, ${CREDIT}`)).toEqual(["copied"]);
  });

  it("name every copied passage once, however long it is", () => {
    const first = "A village has voted to keep its church clock 4 minutes wrong";
    const second = "The repair would have cost 3,500 euros, half of what the roof took";

    expect(sentencesOf("x", { post: `${first}. We nodded. ${second}, ${CREDIT}` })).toEqual([
      "The post repeated 10 or more words in a row from the story outside quotation marks: " +
        '"a village has voted to keep its church clock 4 minutes wrong" and ' +
        '"the repair would have cost 3500 euros half of what the roof took"',
    ]);
  });

  it.each([
    [
      "linkedin",
      "walk the racks with the list in your hand before you order anything new",
      "Walk the racks with the list in your hand before you order anything new",
    ],
    [
      "x",
      "terrible for business please clean your chain",
      "Half the bikes brought in with a “gear problem” only had a dirty chain",
    ],
  ] as const)("refuse ten words in a row from the %s prompt", (network, _shown, passage) => {
    const post = `${CLOCK_POSTS[network].slice(0, 180)} (via The Fen Gazette)\n\n${passage}.`;

    expect(codesOf(network, post)).toEqual(["copied_prompt"]);
    expect(postGuides[network].prompt.toLowerCase()).toContain(
      passage.toLowerCase().replace(/[“”]/g, '"'),
    );
  });
});

describe("the publisher's own name", () => {
  const FROM = "The Fen Gazette";
  const creditedTo = (network: "linkedin" | "x", publisher: string) =>
    CLOCK_POSTS[network].replace(FROM, publisher);

  it.each([
    "techcrunch.com",
    "Law.com",
    "Phys.org",
    "Total Landscape Care",
    "Landscape Management",
    "FOX 5",
    "9to5Mac",
    "My Modern Met",
    "We've Seen; Tag a Friend",
    "The Journal — “Unlock”",
    '12" Vinyl #1 👍',
    "Free Trial at $79",
  ])("lets a post on either network name %s", (publisher) => {
    expect(codesOf("linkedin", creditedTo("linkedin", publisher), { publisher })).toEqual([]);
    expect(codesOf("x", creditedTo("x", publisher), { publisher })).toEqual([]);
  });

  it.each([
    ["techcrunch.com", "It is late (via TechCrunch.com)."],
    ["TechCrunch.com", "“It is late,” says techcrunch.com."],
    ["The Landscape", "The clock is in The Landscape's pages."],
    ["FOX 5", "It is late, says Fox\n5: nobody minds."],
    ["techcrunch.com", "時計は遅れていますとtechcrunch.comによる"],
    ["FOX 5", "In 1957, 112 of 4 paid 3,500, says FOX 5."],
    ["AP", "Apples are late, says AP."],
    ["The Royal Journal of Church Clocks", "So says “The Royal Journal of Church Clocks”."],
  ])("knows %s in: %s", (publisher, post) => {
    expect(codesOf("x", post, { publisher })).toEqual([]);
  });

  it.each([
    ["link", "techcrunch.com", "Read techcrunch.com/some-path"],
    ["link", "techcrunch.com", "Read techcrunch.com/"],
    ["link", "techcrunch.com", "Read www.techcrunch.com"],
    ["link", "techcrunch.com", "Read https://techcrunch.com"],
    ["link", "techcrunch.com", "Read news.techcrunch.com"],
    ["link", "techcrunch.com", "Read techcrunch.com.evil"],
    ["link", "techcrunch.com", "Read techcrunch.com?page=late"],
    ["link", "techcrunch.com", "Read techcrunch.com-late.evil"],
    ["link", "techcrunch.com", "Read evil.test/techcrunch.com"],
    ["link", "techcrunch.com", "Read [this](techcrunch.com)"],
    ["link", "techcrunch.com", "Write to clock@techcrunch.com"],
    ["link", "techcrunch.com", "Read ledger.com"],
    ["link", "Law", "Read law.com"],
    ["link", "App", "Read cash.app"],
    ["hashtag", "Clocks", "Late again #Clocks"],
    ["number", "FOX 5", "5 people minded"],
    ["number", "FOX 5", "It cost FOX 5,000 of them"],
    ["banned_phrase", "Total Landscape Care", "This is a new landscape"],
    ["banned_phrase", "Landscape", "This is a new landscape"],
    ["banned_phrase", "The Thing", "Here's the thing"],
    ["opener", "AP", "AP has a story"],
    ["opener", "Fen Gazette", "The Fen Gazette has a story"],
  ])("still refuses a post for %s beside the name %s: %s", (code, publisher, sentence) => {
    expect(codesOf("x", `${sentence}, says ${publisher}.`, { publisher })).toEqual([code]);
  });

  it("is no word of a copied passage, which is named whole", () => {
    const publisher = "The Sunday Clock";
    const text =
      "Its hands ran fast for years and nobody ever, The Sunday Clock says, wrote to the parish " +
      "about it. The Sunday Clock has asked everybody in the village how late they were. The " +
      "Sunday Clock counted.";
    const copied = (passage: string) =>
      `The post repeated 10 or more words in a row from the story outside quotation marks: "${passage}"`;
    const problemsIn = (post: string) => sentencesOf("x", { facts: [], post }, { publisher, text });

    expect(
      problemsIn("We know that hands ran fast for years and nobody ever, The Sunday Clock says."),
    ).toEqual([]);
    expect(
      problemsIn("We know its hands ran fast for years and nobody ever, The Sunday Clock says so."),
    ).toEqual([copied("its hands ran fast for years and nobody ever the sunday clock says")]);
    expect(
      problemsIn(
        "We heard The Sunday Clock has asked everybody in the village how late they were. The " +
          "Sunday Clock knows.",
      ),
    ).toEqual([
      copied(
        "the sunday clock has asked everybody in the village how late they were the sunday clock",
      ),
    ]);
    expect(
      problemsIn("So its hands ran fast for years and nobody ever, The Sunday Clock tells us."),
    ).toEqual([]);
  });

  it("may be all that a fact quotes, and is told to the writer as it was written", () => {
    const publisher = "techcrunch.com";
    const facts = [{ quote: "TechCrunch.com" }, { quote: "techcrunch.com told us" }];
    const post = "Comment “TechCrunch.com” below.";

    expect(sentencesOf("x", { facts, post }, { publisher })).toEqual([
      "The post asked for comments, follows, reposts, likes or messages: Comment “TechCrunch.com”",
      "A quote in facts is not word for word from the story: techcrunch.com told us",
    ]);
  });
});

describe("the checks of LinkedIn", () => {
  const rest = `\n\n${CLOCK_POSTS.linkedin.split("\n\n").slice(1).join("\n\n")}`;

  it("measure the post, its first line and its paragraphs", () => {
    const long = `${"The clock is fast and nobody minds it at all, says The Fen Gazette. ".repeat(5)}`;

    expect(sentencesOf("linkedin", { post: `The clock is fast, ${CREDIT}` })).toEqual([
      "The post was shorter than 200 characters. Its length was: 40",
    ]);
    expect(sentencesOf("linkedin", { post: `${"a".repeat(141)}${rest}` })).toEqual([
      "The first line must stand alone and be under 140 characters, followed by an empty line; its length was: 141",
    ]);
    expect(sentencesOf("linkedin", { post: `A clock.\n\n${long.trim()}` })).toEqual([
      "A paragraph was longer than 320 characters; split it with an empty line. It starts with: The clock is fast and nobody minds it at…",
    ]);
  });

  it("allow 1300 characters and no more", () => {
    const rest = "\n\nThe clock is fast, says The Fen Gazette.".repeat(30);

    expect(sentencesOf("linkedin", { post: `${"a".repeat(1300 - rest.length)}${rest}` })).toEqual(
      [],
    );
    expect(sentencesOf("linkedin", { post: `${"a".repeat(1301 - rest.length)}${rest}` })).toEqual([
      "The post was longer than 1300 characters. Its length was: 1301",
    ]);
  });

  it("refuse markdown, a single person and an opening used before", () => {
    const previousPosts = [
      "A parish looked at a free repair for its church clock and turned it DOWN\n\nMore",
    ];

    expect(sentencesOf("linkedin", { post: `**A clock.**${rest}` })).toEqual([
      "LinkedIn shows markdown as raw signs, so write without ** or # or backticks.",
    ]);
    expect(sentencesOf("linkedin", { post: `Today I’m late.${rest}` })).toEqual([
      'The post speaks for a company, so write "we" and "our". It said: I\'m',
    ]);
    expect(codesOf("linkedin", `“I know,” he said. Part I is over.${rest}`)).toEqual([]);
    expect(sentencesOf("linkedin", {}, { previousPosts })).toEqual([
      "The first line repeats the first line of a previous post.",
    ]);
    expect(sentencesOf("linkedin", {}, { previousPosts: ["Another clock"] })).toEqual([]);
  });
});

describe("the checks of X", () => {
  it.each([
    [
      "The post had too many figures. Keep the one that matters.",
      "In 1957, 112 of 4 and 9 paid 3,500",
    ],
    [
      "The post said what something is not before saying what it is: That's not late, that's",
      "That's not late, that's a habit",
    ],
    ["The post had a semicolon.", "It is fast; nobody minds"],
    [
      "The post pushed for replies or clicks with a stock line, which X marks and ranks lower: Here's why",
      "Here's why it stays",
    ],
  ])("say %s", (sentence, text) => {
    expect(sentencesOf("x", { post: `${text}, ${CREDIT}` })).toEqual([sentence]);
  });

  it.each([
    "The Fen Gazette says the clock is fast.",
    "Breaking: the clock is fast, The Fen Gazette says.",
  ])("refuse the news opening of %s", (post) => {
    expect(sentencesOf("x", { post })).toEqual([
      "The post opened with the publisher or a news label. Open with the fact, the quote or our view.",
    ]);
  });

  it("allow 280 by X's own count and no more", () => {
    const credit = ` ${CREDIT}`;
    const fits = `${"€".repeat((280 - credit.length) / 2)}${credit}`;

    expect(sentencesOf("x", { post: fits })).toEqual([]);
    expect(sentencesOf("x", { post: `a${fits}` })).toEqual([
      "The post is too long. X's count must be at most 280, so cut a sentence. It was: 281",
    ]);
  });
});
