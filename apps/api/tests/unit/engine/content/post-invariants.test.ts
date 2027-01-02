import type { ContentNetwork } from "@huglead/db";
import { contentNetworks } from "@huglead/shared/constants";
import { cleanUntrustedText, xPostLength } from "@huglead/shared/utils";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { postGuides, postProblems } from "../../../../src/engine/content/post-guides.js";
import { CLOCK_ARTICLE, CLOCK_POSTS, CLOCK_STORY } from "../../../helpers/written-posts.js";

const INVENTED_QUOTE = "“Nobody ever said this about it”";
const UNTOLD_PUBLISHER = "The Reed Courier";
const MAX_NAME_LENGTH = 80;
const NAME_PARTS = [
  "TechCrunch.com",
  "www.",
  "https://",
  "@",
  "#1",
  "FOX 5",
  "9to5Mac",
  "$79",
  "Landscape",
  "Game Changer",
  "Unlock",
  "My",
  "We've Seen",
  "Follow Us",
  'Comment "Yes"',
  "“Real”",
  '"',
  "Free Trial",
  "The",
  "the",
  " - ",
  "—",
  ";",
  "**",
  "👍",
  "時計",
  "Who Else",
];
const NOT_IN_A_WORD = /[^\p{L}\p{N} ]/gu;

function spoken(text: string): string[] {
  return text
    .toLowerCase()
    .replace(NOT_IN_A_WORD, "")
    .split(/\s+/)
    .filter((word) => word !== "");
}

function sharesTenWords(text: string, original: string): boolean {
  const words = spoken(text);
  const whole = ` ${spoken(original).join(" ")} `;

  return words.some(
    (_, at) => at + 10 <= words.length && whole.includes(` ${words.slice(at, at + 10).join(" ")} `),
  );
}

function isPartOf(sentence: string, name: string): boolean {
  return ` ${spoken(sentence).join(" ")} `.includes(` ${spoken(name).join(" ")} `);
}

function passageOf(text: string): fc.Arbitrary<string> {
  const words = text.replace(/[“”"]/g, "").split(/\s+/);

  return fc
    .tuple(fc.nat(words.length - 1), fc.integer({ min: 1, max: 24 }))
    .map(([start, length]) => words.slice(start, start + length).join(" "));
}

function postFor(network: ContentNetwork): fc.Arbitrary<string> {
  const paragraphs = CLOCK_POSTS[network].split("\n\n");
  const addition = fc.oneof(
    passageOf(CLOCK_ARTICLE),
    passageOf(postGuides[network].prompt),
    passageOf(CLOCK_ARTICLE).map((passage) => `“${passage}”`),
    fc.constantFrom(
      INVENTED_QUOTE,
      `So says ${UNTOLD_PUBLISHER}.`,
      "€".repeat(60),
      CLOCK_POSTS.linkedin,
    ),
  );

  return fc
    .array(fc.tuple(fc.nat(paragraphs.length), addition), { maxLength: 2 })
    .map((additions) =>
      additions
        .reduce<string[]>((post, [at, text]) => post.toSpliced(at, 0, text), paragraphs)
        .join("\n\n"),
    );
}

function publisherName(): fc.Arbitrary<string> {
  return fc
    .oneof(
      fc.string({ unit: "grapheme", minLength: 1, maxLength: MAX_NAME_LENGTH }),
      fc
        .tuple(
          fc.array(fc.constantFrom(...NAME_PARTS), { minLength: 1, maxLength: 5 }),
          fc.constantFrom("", " "),
        )
        .map(([parts, between]) => parts.join(between)),
      passageOf(CLOCK_ARTICLE),
      passageOf(postGuides.x.prompt),
    )
    .map((name) => cleanUntrustedText(name, MAX_NAME_LENGTH).trim())
    .filter((name) => /[\p{L}\p{N}]/u.test(name));
}

function namingPosts(name: string): Readonly<Record<ContentNetwork, string>> {
  return {
    linkedin:
      "Villagers in one place are 4 minutes early, and they voted to stay that way.\n\n" +
      `“It’s the rest of the country that’s late,” one of them told ${name}. An engineer would ` +
      "have fixed it for free.\n\n" +
      `We like that, and so does ${name}'s reporter. Being wrong together works (via ${name})`,
    x: `Villagers in one place are 4 minutes early and want to stay that way, says ${name}.`,
  };
}

describe.each(contentNetworks)("the name of any publisher, for %s", (network) => {
  const codesOf = (publisher: string, title: string, addition = "") =>
    postProblems(
      network,
      { facts: [{ quote: publisher }], post: `${namingPosts(publisher)[network]}${addition}` },
      { ...CLOCK_STORY, publisher, title },
    ).map(({ code }) => code);

  it("is refused in a clean post, and only for being there", () => {
    fc.assert(
      fc.property(publisherName(), (publisher) => {
        expect(codesOf(publisher, "")).toEqual(["names_source"]);
      }),
      { numRuns: 500 },
    );
  });

  it("never makes a clean post fail when the story is about the publisher", () => {
    fc.assert(
      fc.property(publisherName(), (publisher) => {
        expect(codesOf(publisher, `Inside ${publisher}`)).toEqual([]);
      }),
      { numRuns: 500 },
    );
  });

  it("hides nothing that is wrong beside it", () => {
    const wrong = fc.constantFrom(
      ["link", "See ledger.example/clock"],
      ["number", "It took 31337 years"],
      ["hashtag", "#clocks"],
      ["invented_quote", INVENTED_QUOTE],
      ["begs", "Repost if so"],
    );
    const besideIt = fc
      .tuple(publisherName(), wrong)
      .filter(([publisher, [, sentence = ""]]) => !isPartOf(sentence, publisher));

    fc.assert(
      fc.property(besideIt, ([publisher, [code, sentence = ""]]) => {
        expect(codesOf(publisher, publisher, `\n\n${sentence}`)).toContain(code);
      }),
      { numRuns: 300 },
    );
  });
});

describe.each(contentNetworks)("any post the checks let through for %s", (network) => {
  const story = { ...CLOCK_STORY, publisher: UNTOLD_PUBLISHER };

  it("fits the network, copies neither story nor prompt, quotes only the story and keeps its source", () => {
    let passed = 0;

    fc.assert(
      fc.property(postFor(network), (post) => {
        if (postProblems(network, { facts: [], post }, story).length > 0) {
          return;
        }

        passed += 1;
        const length = network === "x" ? xPostLength(post) : post.length;

        expect(length).toBeLessThanOrEqual(network === "x" ? 280 : 1500);
        expect(sharesTenWords(post.replace(/“[^”]+”/g, " | "), CLOCK_ARTICLE)).toBe(false);
        expect(sharesTenWords(post, postGuides[network].prompt)).toBe(false);
        expect(post).not.toContain(INVENTED_QUOTE);
        expect(post).not.toContain(UNTOLD_PUBLISHER);
      }),
      { numRuns: 500 },
    );
    expect(passed).toBeGreaterThan(50);
  });
});

it("refuses an X post by the same count the dialog shows, for any text", () => {
  const text = fc.oneof(
    fc.string({ unit: "grapheme", maxLength: 320 }),
    fc
      .tuple(fc.integer({ min: 0, max: 300 }), fc.constantFrom("a", "€", "👍", "時"))
      .map(([length, sign]) => sign.repeat(length)),
  );

  fc.assert(
    fc.property(text, (words) => {
      const post = words.trim() || "a";
      const problems = postProblems("x", { facts: [], post }, CLOCK_STORY);

      expect(problems.some(({ code }) => code === "too_long")).toBe(xPostLength(post) > 280);
    }),
  );
});
