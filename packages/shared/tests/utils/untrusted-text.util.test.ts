import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cleanUntrustedText } from "../../src/utils/untrusted-text.util.js";

const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Cs}\p{Variation_Selector}]/gu;
const JOINER = "\u200D";
const JOINER_IN_EMOJI =
  /(?<=\p{Extended_Pictographic}\p{Emoji_Modifier}?)\u200D(?=\p{Extended_Pictographic})/gu;

const tagCharacters = String.fromCodePoint(0xe0069, 0xe0067, 0xe006e);
const technologist = "\u{1F469}\u200D\u{1F4BB}";
const tonedTechnologist = "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}";
const family = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}";
const heartOnFire = "\u2764\u200D\u{1F525}";
const flag = "\u{1F1E9}\u{1F1EA}";
const keycap = "1\u20E3";
const joinedEmoji = [technologist, tonedTechnologist, family, heartOnFire];

const anyText = fc.string({ unit: "binary" });
const anyCharacters = fc.string({ maxLength: 2, unit: "binary" });

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

function longestWholePart(text: string, maxLength: number): string {
  const ends = Array.from(graphemes.segment(text), ({ index, segment }) => index + segment.length);

  return text.slice(0, ends.findLast((end) => end <= maxLength) ?? 0);
}

describe("cleanUntrustedText", () => {
  it.each([
    ["zero-width characters", "or\u200Bb\u2060it\uFEFF", "orbit"],
    ["bidirectional controls", "\u202Eorbit\u2066", "orbit"],
    ["tag characters", `orbit${tagCharacters}`, "orbit"],
    ["variation selectors", `orbit\uFE0F${String.fromCodePoint(0xe0100)}`, "orbit"],
    ["control characters except newline and tab", "\u0007or\r\n\tbit\u009F", "or\n\tbit"],
    ["lone surrogates", "or\uD83Dbit\uDE00", "orbit"],
    ["a joiner in a word and beside one emoji", "or\u200Dbit \u{1F469}\u200D", "orbit \u{1F469}"],
    ["two joiners between emoji", "\u{1F469}\u200D\u200D\u{1F4BB}", "\u{1F469}\u{1F4BB}"],
    ["a variation selector in a joined emoji", "\u2764\uFE0F\u200D\u{1F525}", heartOnFire],
    ["a decomposed accent, also behind an invisible character", "e\u200B\u0301", "\u00E9"],
    ["surrounding whitespace", " \n orbit \t", "orbit"],
  ])("cleans %s", (_case, text, cleaned) => {
    expect(cleanUntrustedText(text, 100)).toBe(cleaned);
  });

  it.each(joinedEmoji)("keeps the joined emoji %s", (emoji) => {
    expect(cleanUntrustedText(`Hi ${emoji}!`, 100)).toBe(`Hi ${emoji}!`);
  });

  it("strips every hidden character, and between two emoji all but the joiner", () => {
    const hidden = Array.from({ length: 0x110000 }, (_, code) => String.fromCodePoint(code)).filter(
      (character) => character.search(HIDDEN) !== -1,
    );
    const left = hidden.filter(
      (character) =>
        cleanUntrustedText(`a${character}b`, 100) !== "ab" ||
        cleanUntrustedText(`\u{1F469}${character}\u{1F4BB}`, 100) !== "\u{1F469}\u{1F4BB}",
    );

    expect(left).toStrictEqual([JOINER]);
    expect(cleanUntrustedText(`a${JOINER}b`, 100)).toBe("ab");
  });

  it("changes nothing else than keeping joiners between two emoji", () => {
    const part = fc.oneof(
      fc.constantFrom("a", "1", " ", "\u{1F469}", "\u{1F3FD}", "\u2764", "\u{1F4BB}", "\u2194"),
      fc.constantFrom(
        JOINER,
        JOINER,
        "\uFE0F",
        "\u200B",
        "\u{E0069}",
        "\uD83D",
        "\u0301",
        "\u0338",
      ),
      anyCharacters,
    );

    fc.assert(
      fc.property(fc.array(part, { maxLength: 12 }), (parts) => {
        const text = parts.join("");
        const cleaned = cleanUntrustedText(text, Number.POSITIVE_INFINITY);

        expect(cleaned.replace(JOINER_IN_EMOJI, "")).toBe(
          text.replace(HIDDEN, "").normalize("NFC").trim(),
        );
      }),
      { examples: [[["\u{1F469}", JOINER, "\u2194", "\u0338"]]], numRuns: 2000 },
    );
  });

  it("cuts before an emoji that does not fit, never inside it", () => {
    const emoji = [
      ...joinedEmoji,
      flag,
      keycap,
      "1\uFE0F\u20E3",
      "\u{1F600}",
      "\u{1F469}\u{1F3FD}",
    ];
    const part = fc.constantFrom(...emoji, "a", "1", " ");

    fc.assert(
      fc.property(fc.array(part, { maxLength: 6 }), fc.nat({ max: 40 }), (parts, maxLength) => {
        const text = parts.join("").trim();
        const cleaned = text.replaceAll("\uFE0F", "");

        expect(cleanUntrustedText(text, maxLength)).toBe(longestWholePart(cleaned, maxLength));
      }),
      {
        examples: [
          [[flag], 2],
          [[keycap], 1],
          [["1\uFE0F\u20E3"], 1],
        ],
        numRuns: 1000,
      },
    );
  });

  it("returns well-formed NFC text within the limit for any input", () => {
    fc.assert(
      fc.property(anyText, fc.nat({ max: 20 }), (text, maxLength) => {
        const cleaned = cleanUntrustedText(text, maxLength);

        expect(cleaned.length).toBeLessThanOrEqual(maxLength);
        expect(cleaned.isWellFormed()).toBe(true);
        expect(cleaned).toBe(cleaned.normalize("NFC"));
      }),
    );
  });
});
