import { describe, expect, it } from "vitest";
import { filmChapterAt, filmChapterShare } from "../../src/lib/film-chapters";

const STARTS = [0, 2, 5];

describe("filmChapterAt", () => {
  it("names the chapter that a moment of the film belongs to", () => {
    expect([0, 1.9, 2, 4, 5, 9].map((seconds) => filmChapterAt(STARTS, seconds))).toEqual([
      0, 0, 1, 1, 2, 2,
    ]);
  });

  it("names the chosen chapter when the browser stops a frame before its start", () => {
    expect(filmChapterAt(STARTS, 4.96)).toBe(2);
  });
});

describe("filmChapterShare", () => {
  it("grows from nothing to the whole chapter and stays there", () => {
    expect([1, 2, 3.5, 5, 9].map((seconds) => filmChapterShare(2, 5, seconds))).toEqual([
      0, 0, 0.5, 1, 1,
    ]);
  });
});
