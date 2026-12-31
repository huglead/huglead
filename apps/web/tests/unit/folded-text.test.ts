import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { foldText, type TextRoom } from "../../src/lib/folded-text";

const BUTTON = "\uE000";
const BUTTON_WIDTH = 6;
const FAMILY = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}";
const ACCENTED = "e\u0302\u0301";

function charactersOf(text: string): string[] {
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

function linesOf(text: string, width: number): number {
  return text.split("\n").reduce((count, line) => {
    let lines = 1;
    let used = 0;

    for (const word of line.split(/(\s+)/u)) {
      const isSpace = word.trim() === "";
      const length = word === BUTTON ? BUTTON_WIDTH : charactersOf(word).length;

      if (isSpace || used + length <= width) {
        used += length;
        continue;
      }

      lines += used === 0 ? 0 : 1;
      lines += Math.ceil(length / width) - 1;
      used = length % width === 0 ? width : length % width;
    }

    return count + lines;
  }, 0);
}

function roomOf(lines: number, width: number): TextRoom {
  return {
    hasRoomFor: (text) => linesOf(text, width) <= lines,
    hasRoomForCut: (text) => linesOf(`${text} ${BUTTON}`, width) <= lines,
  };
}

describe("foldText", () => {
  it("leaves a text that fits as it is, blank lines included", () => {
    expect(foldText("  First.\n\nSecond.\n", roomOf(4, 20))).toEqual({
      isCut: false,
      text: "First.\n\nSecond.",
    });
  });

  it("drops only the blank lines when that is enough to show every word", () => {
    expect(foldText("One.\n\nTwo.\n \nThree.", roomOf(4, 20))).toEqual({
      isCut: false,
      text: "One.\nTwo.\nThree.",
    });
  });

  it("ends after the last whole word that leaves room for the button, without its comma", () => {
    expect(foldText("We buy lists,\n\nand they are old.", roomOf(1, 22))).toEqual({
      isCut: true,
      text: "We buy lists",
    });
    expect(foldText("We buy lists, and they are always very old.", roomOf(2, 20))).toEqual({
      isCut: true,
      text: "We buy lists, and they are",
    });
  });

  it("doesn't end on a line that only holds a dot", () => {
    expect(foldText("News\n.\n.\n.\n.\nMore below", roomOf(4, 20))).toEqual({
      isCut: true,
      text: "News",
    });
  });

  it.each([
    ["letters", "a"],
    ["emoji made of several", FAMILY],
    ["letters with accents of their own", ACCENTED],
  ])("fills the lines with a text without spaces, and never splits %s", (_what, character) => {
    const { isCut, text } = foldText(character.repeat(200), roomOf(4, 20));

    expect(isCut).toBe(true);
    expect(text).toBe(character.repeat(4 * 20 - " ".length - BUTTON_WIDTH));
  });

  it("never takes more lines than its limit or splits a character, for any text and width", () => {
    const word = fc.string({ maxLength: 60, unit: "grapheme" });
    const space = fc.constantFrom(" ", "\n", "\n\n", ", ", "");

    fc.assert(
      fc.property(
        fc.array(fc.tuple(word, space), { maxLength: 40 }),
        fc.integer({ max: 5, min: 1 }),
        fc.integer({ max: 80, min: 8 }),
        (parts, lines, width) => {
          const whole = parts.flat().join("");
          const room = roomOf(lines, width);
          const { isCut, text } = foldText(whole, room);
          const shown = charactersOf(text);
          const dense = whole.trim().replaceAll(/\s*\n\s*/gu, "\n");

          expect(isCut ? room.hasRoomForCut(text) : room.hasRoomFor(text)).toBe(true);

          if (isCut) {
            expect(charactersOf(dense).slice(0, shown.length)).toEqual(shown);
          } else {
            expect([whole.trim(), dense]).toContain(text);
          }
        },
      ),
    );
  });
});
