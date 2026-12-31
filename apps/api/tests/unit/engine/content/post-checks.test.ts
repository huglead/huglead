import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { withOpenFirstLine } from "../../../../src/engine/content/linkedin-checks.js";
import type { WrittenPost } from "../../../../src/engine/content/post-checks.js";
import { postGuides, postProblems } from "../../../../src/engine/content/post-guides.js";
import { answerWith, CLOCK_POSTS, CLOCK_STORY as STORY } from "../../../helpers/written-posts.js";

const EXAMPLE = /^[A-Z][A-Z ]{2,}: .*\n([\s\S]*?)(?=\n\n(?:[A-Z][A-Z ]{2,}: |# ))/gm;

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
    ["dash", "Late again – and proud"],
    ["dash", "Late again—and proud"],
    ["begs", 'Comment "clock" below'],
    ["claimed_experience", "We’ve seen this before"],
    ["claimed_experience", "I tried a wrong clock"],
    ["claimed_experience", "I’ve never met a verger"],
    ["claimed_experience", "My team would be late"],
    ["banned_phrase", "A real game changer"],
    ["not_this_but_that", "That’s not late, that’s a habit"],
    ["number", "It took 13 years"],
    ["number", "3 things to do:\n1/ Look up\n2/ Wait"],
    ["number", "Two villages, 5 things:\n> Look up\n> Wait\n> Look again"],
    ["offer", "Try it, free for you"],
    ["invented_quote", "“Time is only a word,” they said"],
  ])("refuse a post for %s: %s", (code, sentence) => {
    expect(codesOf("x", `${sentence}, and nobody minds.`)).toEqual([code]);
  });

  it.each([
    ["an opinion", "I’d try a wrong clock"],
    ["an experience somebody else tells", "“I lost my job over it,” he said"],
    ["a worn-out phrase somebody else says", "“It’s a game changer for the village,” he said"],
    ["something that is not so", "That’s not late. Nobody runs for a bus"],
    ["a name in code", "Run clock_stop first"],
    ["as many steps as it lists", "3 things to do:\n1/ Look up\n2/ Wait\n3/ Look again"],
    ["as many arrows as it lists", "Two villages, 3 rules:\n→ Look up\n→ Wait\n→ Look again"],
    ["as many > lines as it lists", "Two villages, 3 rules:\n> Look up\n> Wait\n> Look again"],
    ["as many bullets as it lists", "Two villages, 3 rules:\n• Look up\n• Wait\n• Look again"],
  ])("let a post through with %s", (_label, sentence) => {
    const text = `${STORY.text} “I lost my job over it. It’s a game changer for the village.”`;

    expect(codesOf("x", `${sentence}, and nobody minds.`, { text })).toEqual([]);
  });

  it.each([
    ["We tried it in our own office", ["claimed_experience"]],
    ["We tested this on ourselves", ["claimed_experience"]],
    ["We lost a week to the same mistake", ["claimed_experience"]],
    ["We’ve just built one", ["claimed_experience"]],
    ["We’d have tried it", []],
    ["It works better than we expected", []],
  ])("tell what the company went through from what it thinks: %s", (sentence, codes) => {
    expect(codesOf("x", `${sentence}, and nobody minds.`)).toEqual(codes);
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${sentence}.`)).toEqual(codes);
  });

  it("name what was wrong in the words the writer reads", () => {
    const post = "Nothing beats 13 clocks: a game changer - says The Fen Gazette.";

    expect(sentencesOf("x", { facts: [{ quote: "It ran slow" }], post })).toEqual([
      "The post joined two thoughts with a dash.",
      "The post used a worn-out phrase: game changer",
      "The post mentioned where the story was published. Tell it as something that happened, " +
        "without the publisher, an article, a report about it or an interview. It said: " +
        "The Fen Gazette",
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
    expect(codesOf("x", `${sentence}, and nobody minds.`)).toEqual([]);
  });

  it("know a decimal comma and a rounded amount", () => {
    const text = "It lost 2.1 minutes and 9 million euros. Repairs took 6000 hours.";

    expect(codesOf("x", "It lost 2,1 minutes in 6 repairs.", { text })).toEqual([]);
    expect(codesOf("x", "It lost 2,2 minutes.", { text })).toEqual(["number"]);
  });

  it.each([
    ["to whole millions", "105 million kilos came in", []],
    ["to one decimal", "105.3 million kilos came in", []],
    ["to a whole percent", "About 48% of it is dirty", []],
    ["to millions the story writes out", "1.3 million people watched", []],
    ["to hundreds, and says so", "About 1,300 people were hired", []],
    ["from a decimal comma", "13 tonnes were lost", []],
    ["up by too much", "106 million kilos came in", ["number"]],
    ["down where it goes up", "About 47% of it is dirty", ["number"]],
    ["to the wrong decimal", "105.2 million kilos came in", ["number"]],
    ["to the wrong hundred", "About 1,200 people were hired", ["number"]],
    ["to hundreds, but tells it as exact", "1,300 people were hired", ["number"]],
    ["so far that a quarter is made up", "It cost 2 billion", ["number"]],
    ["to nothing", "It fell by 0 points", ["number"]],
    ["although it is a year", "It ends around 2030", ["number"]],
  ])("weigh a figure of the story rounded %s: %s", (_label, sentence, codes) => {
    const text =
      `${STORY.text} It imported 105.27 million kilos in 2026, 47.6% of it dirty. ` +
      "It hired 1,283 people, and 1,283,000 watched. It cost 1.6 billion, 12,8 tonnes were lost " +
      "and it fell by 0.4 points.";

    expect(codesOf("x", `${sentence}, and nobody minds.`, { text })).toEqual(codes);
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${sentence}.`, { text })).toEqual(codes);
  });

  it.each([
    ["The roof cost $1.28 million", "It cost $1.3 million", []],
    ["The roof cost $1.28 million", "It cost $1.3m", []],
    ["The roof cost $1.28 million", "It cost $1.3 billion", ["number"]],
    ["The roof cost $1.28 million", "It cost $1.3 trillion", ["number"]],
    ["The roof cost $1.28 million", "It took 1.3 hours", ["number"]],
    ["The roof cost $1.28B", "It cost $1.3 billion", []],
    ["A $1.28-billion roof", "It cost $1.3bn", []],
    ["The roof is 12.8 m long", "It is 13 metres long", []],
    ["The clock drew 1,283,000 people", "It drew 1.3 million people", []],
    ["The clock drew 1,283,000 people", "It drew 1.3 billion people", ["number"]],
    ["It holds 47.6% of the wool", "It holds 48 percent of the wool", []],
    ["It holds 47.6 per cent of the wool", "It holds 48% of the wool", []],
    ["It holds 47.6% of the wool", "It holds wool from 48 farms", ["number"]],
    ["It holds wool from 47.6 farms", "It holds 48% of the wool", ["number"]],
  ])("round a figure to the same amount and unit only: %s / %s", (told, post, codes) => {
    const text = `${STORY.text} ${told}.`;

    expect(codesOf("x", post, { text })).toEqual(codes);
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${post}.`, { text })).toEqual(codes);
  });

  it("know the whole number nearest to a figure of the story, and neither of its neighbours", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1000, max: 99_000 }), (hundredths) => {
        const nearest = Math.floor((hundredths + 50) / 100);
        const text = `The village sold ${(hundredths / 100).toFixed(2)} tonnes.`;
        const codesFor = (told: number) => codesOf("x", `It sold ${String(told)} tonnes`, { text });

        expect(codesFor(nearest)).toEqual([]);
        expect(codesFor(nearest - 1)).toEqual(["number"]);
        expect(codesFor(nearest + 1)).toEqual(["number"]);
      }),
    );
  });

  it("refuse the company's own price, and let another one from the story pass", () => {
    const text = "The repair cost $79 and the roof $80.";

    expect(codesOf("x", "It cost $79 to do.", { text })).toEqual(["offer"]);
    expect(codesOf("x", "It cost $80 to do.", { text })).toEqual([]);
    expect(codesOf("x", "It cost $79 to do.", { offer: "Ask us for a price", text })).toEqual([]);
  });

  it("refuse ten words in a row from the story, but not nine, and not inside quotation marks", () => {
    const nine = "last week an engineer offered to put it right";
    const passage = `${nine} for`;
    const said = `“${nine} for nothing” is how it went.`;

    expect(sentencesOf("x", { post: `So ${nine} today.` })).toEqual([]);
    expect(sentencesOf("x", { post: said })).toEqual([]);
    expect(sentencesOf("x", { post: `So ${passage} them.` })).toEqual([
      `The post repeated 10 or more words in a row from the story outside quotation marks: "${passage}"`,
    ]);
  });

  it("refuse a copied passage that has a word the post quotes further on", () => {
    const passage = "the repair would have cost 3,500 euros, half of what";

    expect(codesOf("x", `So ${passage} “half” buys.`)).toEqual(["copied"]);
  });

  it("name every copied passage once, however long it is", () => {
    const first = "A village has voted to keep its church clock 4 minutes wrong";
    const second = "The repair would have cost 3,500 euros, half of what the roof took";

    expect(sentencesOf("x", { post: `${first}. We nodded. ${second}.` })).toEqual([
      "The post repeated 10 or more words in a row from the story outside quotation marks: " +
        '"a village has voted to keep its church clock 4 minutes wrong" and ' +
        '"the repair would have cost 3500 euros half of what the roof took"',
    ]);
  });
});

describe("the words a writer learns from", () => {
  it.each([
    ["linkedin", "Open the payout page and read the account number out loud"],
    ["x", "Everybody plans for the rent going up. Nobody plans for their own knees"],
  ] as const)("can't come back in a %s post", (network, passage) => {
    expect(postGuides[network].prompt).toContain(passage);
    expect(codesOf(network, `${CLOCK_POSTS[network].slice(0, 180)}\n\n${passage}.`)).toEqual([
      "copied_prompt",
    ]);
  });

  it.each([
    ["linkedin", 4],
    ["x", 9],
  ] as const)("have %s examples that break no rule and name no publisher", (network, count) => {
    const { prompt } = postGuides[network];
    const examples = Array.from(prompt.matchAll(EXAMPLE), ([, example = ""]) => example.trim());
    const problems = examples.flatMap((text) => codesOf(network, text, { text, title: "" }));

    expect(examples).toHaveLength(count);
    expect(problems.filter((code) => !code.startsWith("copied"))).toEqual([]);
    expect(examples.join("\n")).not.toMatch(/\b(?:Courier|Daily|Gazette|Herald|News|Times)\b/);
  });
});

describe("where a story was published", () => {
  it.each([
    "The clock is fast, says The Fen Gazette",
    "The clock is fast (via Fen Gazette)",
    "There is an article about a clock",
    "The clock is reportedly fast",
    "“It’s the rest of the country that’s late,” the verger told reporters",
    "I just read about a clock",
  ])("is refused in: %s", (sentence) => {
    expect(codesOf("x", `${sentence}, and nobody minds.`)).toEqual(["names_source"]);
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${sentence}.`)).toEqual([
      "names_source",
    ]);
  });

  it("isn't told by people who say or count something", () => {
    const post = "The verger says so. An engineer told the parish, and 112 people voted.";

    expect(codesOf("x", post)).toEqual([]);
  });

  it.each([
    ["Time", "Time ran out for the engineer.", []],
    ["Time", "The clock is right. Time says so.", ["names_source"]],
    ["Time", "The clock is fast, says Time.", ["names_source"]],
    ["Time", "It takes time to fix a clock.", []],
    ["People", "The engineer asked, and 112 people voted.", []],
    ["The Verge", "The clock is on the verge of being right.", []],
    ["The Verge", "It is on the verge of being right, says The Verge.", ["names_source"]],
    ["The Information", "The parish asked for the information.", []],
    ["Bloomberg", "The village voted. (Bloomberg)", ["names_source"]],
    ["Reuters", "Reuters: the village voted.", ["names_source"]],
    ["The Register", "The village voted. Source: The Register", ["names_source"]],
    ["The Register", "The village voted. Source: The Register.", ["names_source"]],
    ["Clock Weekly", "Clock Weekly found a clock.", ["names_source"]],
  ])("is told apart from a word like %s: %s", (publisher, post, codes) => {
    expect(codesOf("x", post, { publisher })).toEqual(codes);
  });

  it("may be named when the story is about the publisher itself", () => {
    const post = "The Fen Gazette moves into the church tower.";

    expect(codesOf("x", post, { title: "Fen Gazette leaves its office" })).toEqual([]);
    expect(codesOf("x", post)).toEqual(["names_source"]);
  });

  it.each([
    ["AP", "Apple stops a clock"],
    ["AP", "Japan stops a clock"],
    ["The Sun", "Clock stops on Sunday"],
    ["Time", "How small shops save time"],
    ["People", "What 40 people learned about clocks"],
    ["The Information", "Parish asks for the information"],
  ])("may not be named when %s is only a common word or part of one in: %s", (publisher, title) => {
    const post = `The clock is fast, says ${publisher}.`;

    expect(codesOf("x", post, { publisher, title })).toEqual(["names_source"]);
  });
});

describe("the publisher's own name", () => {
  const about = (publisher: string) => ({ publisher, title: `${publisher} moves` });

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
  ])("lets a post on either network name %s in a story about it", (publisher) => {
    const sentence = `That is what ${publisher} is about.`;
    const linkedinPost = `${CLOCK_POSTS.linkedin}\n\n${sentence}`;

    expect(codesOf("linkedin", linkedinPost, about(publisher))).toEqual([]);
    expect(codesOf("x", sentence, about(publisher))).toEqual([]);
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
  ])("is all that is wrong when a post names %s in: %s", (publisher, post) => {
    expect(codesOf("x", post, about(publisher))).toEqual([]);
    expect(codesOf("x", post, { publisher })).toEqual(["names_source"]);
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
    ["number", "FOX 5", "55 people minded"],
    ["number", "FOX 5", "It cost FOX 5,000 of them"],
    ["banned_phrase", "Total Landscape Care", "This is a new landscape"],
    ["banned_phrase", "Landscape", "This is a new landscape"],
    ["banned_phrase", "The Thing", "Here's the thing"],
  ])("still refuses a post for %s beside the name %s: %s", (code, publisher, sentence) => {
    expect(codesOf("x", `${sentence}, says ${publisher}.`, about(publisher))).toEqual([code]);
  });

  it("is no word of a copied passage, which is named whole", () => {
    const publisher = "The Sunday Clock";
    const text =
      "Its hands ran fast for years and nobody ever, The Sunday Clock says, wrote to the parish " +
      "about it. The Sunday Clock has asked everybody in the village how late they were. The " +
      "Sunday Clock counted.";
    const copied = (passage: string) =>
      `The post repeated 10 or more words in a row from the story outside quotation marks: "${passage}"`;
    const problemsIn = (post: string) =>
      sentencesOf("x", { facts: [], post }, { ...about(publisher), text });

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

    expect(sentencesOf("x", { facts, post }, about(publisher))).toEqual([
      "The post asked for comments, follows, reposts, likes or messages: Comment “TechCrunch.com”",
      "A quote in facts is not word for word from the story: techcrunch.com told us",
    ]);
  });
});

describe("the checks of LinkedIn", () => {
  const rest = `\n\n${CLOCK_POSTS.linkedin.split("\n\n").slice(1).join("\n\n")}`;

  it("measure the post, its first line and its paragraphs", () => {
    const long = "The clock is fast and nobody minds it at all. ".repeat(6).trim();

    expect(sentencesOf("linkedin", { post: "The clock is fast, and nobody minds." })).toEqual([
      "The post was shorter than 200 characters. Its length was: 36",
    ]);
    expect(sentencesOf("linkedin", { post: `${"a".repeat(100)}${rest}` })).toEqual([]);
    expect(sentencesOf("linkedin", { post: `${"a".repeat(101)}${rest}` })).toEqual([
      "The first line must stand alone and be under 100 characters, followed by an empty line; its length was: 101",
    ]);
    expect(sentencesOf("linkedin", { post: `A clock.\n\n${long.slice(0, 260)}` })).toEqual([]);
    expect(sentencesOf("linkedin", { post: `A clock.\n\n${long.slice(0, 261)}` })).toEqual([
      "A paragraph was longer than 260 characters; split it with an empty line. It starts with: The clock is fast and nobody minds it at…",
    ]);
  });

  it("allow 1500 characters and no more", () => {
    const rest = "\n\nThe clock is fast, and nobody minds.".repeat(38);

    expect(sentencesOf("linkedin", { post: `${"a".repeat(1500 - rest.length)}${rest}` })).toEqual(
      [],
    );
    expect(sentencesOf("linkedin", { post: `${"a".repeat(1501 - rest.length)}${rest}` })).toEqual([
      "The post was longer than 1500 characters. Its length was: 1501",
    ]);
  });

  it("refuse markdown and an opening used before", () => {
    const previousPosts = [
      "A parish looked at a free repair for its church clock and turned it DOWN\n\nMore",
    ];

    expect(sentencesOf("linkedin", { post: `**A clock.**${rest}` })).toEqual([
      "LinkedIn shows markdown as raw signs, so write without ** or # or backticks.",
    ]);
    expect(sentencesOf("linkedin", {}, { previousPosts })).toEqual([
      "The first line repeats the first line of a previous post.",
    ]);
    expect(sentencesOf("linkedin", {}, { previousPosts: ["Another clock"] })).toEqual([]);
  });

  it("let a person say I, and a company page only say we", () => {
    const mine = `Today I’m late.\n\n${"The village doesn't mind at all, and says so. ".repeat(5)}`;
    const sentence = 'The post speaks for a company, so write "we" and "our". It said: I\'m';
    const ours = `“I know,” he said. Part I is over.${mine.slice(mine.indexOf("\n"))}`;

    expect(sentencesOf("linkedin", { post: mine }, { speaker: "person" })).toEqual([]);
    expect(sentencesOf("linkedin", { post: mine }, { speaker: "company" })).toEqual([sentence]);
    expect(codesOf("linkedin", ours, { speaker: "company" })).toEqual([]);
  });

  it.each([
    ["emojis", "Late again 🕰️ and proud 😅"],
    ["emojis", "Late again 🤷‍♂️ and proud 👨‍💻"],
    ["labelled", "My take: leave it"],
    ["labelled", "The part that gets me is the vote"],
    ["stock_question", "P.S. When did you last look up?"],
  ])("refuse a post for %s: %s", (code, sentence) => {
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${sentence}`)).toEqual([code]);
  });

  it.each([
    "Late again 🕰️",
    "Late again 🤷‍♂️",
    "Late again 👨‍💻",
    "Late again ❤️‍🔥",
    "Late again, says the Clock™ by Bell® 🕰️",
    "My takeaway was cold by then",
    "The part of the clock with the hands is new",
    "P.S. What do you say when you are late?",
  ])("let a post through with: %s", (sentence) => {
    expect(codesOf("linkedin", `${CLOCK_POSTS.linkedin}\n\n${sentence}`)).toEqual([]);
  });
});

describe("withOpenFirstLine", () => {
  it.each([
    ["A clock.\nIt is fast.\nNobody minds.", "A clock.\n\nIt is fast.\nNobody minds."],
    ["A clock.\n\nIt is fast.", "A clock.\n\nIt is fast."],
    ["A clock.\n \nIt is fast.", "A clock.\n \nIt is fast."],
    ["A clock.", "A clock."],
  ])("makes %j into %j", (post, open) => {
    expect(withOpenFirstLine(post)).toBe(open);
  });
});

describe("the checks of X", () => {
  it.each([
    [
      "The post had too many figures. Keep the one that matters.",
      "In 1957, 112 of 4 and 9 paid 3,500",
    ],
    ["The post had an emoji.", "Late again 🕰️"],
    ["The post had a semicolon.", "It is fast; nobody minds"],
    [
      "The post pushed for replies or clicks with a stock line, which X marks and ranks lower: Here's why",
      "Here's why it stays",
    ],
    [
      "The post pushed for replies or clicks with a stock line, which X marks and ranks lower: What would you add",
      "What would you add? Nothing",
    ],
    [
      "The post opened with a news label. Open with the fact, the quote or our view.",
      "Breaking: the clock is fast",
    ],
  ])("say %s", (sentence, text) => {
    expect(sentencesOf("x", { post: `${text}, and nobody minds.` })).toEqual([sentence]);
  });

  it("allow 280 by X's own count and no more", () => {
    const fits = "€".repeat(140);

    expect(sentencesOf("x", { post: fits })).toEqual([]);
    expect(sentencesOf("x", { post: `a${fits}` })).toEqual([
      "The post is too long. X's count must be at most 280, so cut a sentence. It was: 281",
    ]);
  });
});
