import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hasDraftMark,
  isDraftMark,
  newDraftMark,
} from "../../../../src/engine/content-posts/draft-mark.js";
import { env } from "../../../../src/env.js";

const LINK = "https://news.example/0";

describe("the words that hold a draft's place", () => {
  beforeEach(() => {
    env.ADAPTLYPOST_WEBHOOK_SECRET = "first-secret";
  });

  afterEach(() => {
    env.ADAPTLYPOST_WEBHOOK_SECRET = undefined;
  });

  it("are new each time, known again and short enough for each network", () => {
    const [first, second] = [newDraftMark(null), newDraftMark(LINK)];

    expect(first).not.toBe(newDraftMark(null));
    expect(isDraftMark({ link: null, text: first })).toBe(true);
    expect(isDraftMark({ link: LINK, text: second })).toBe(true);
    expect(first.length).toBeLessThan(280);
  });

  it.each<[string, (mark: string) => string]>([
    ["nothing", () => ""],
    ["a person's words", () => "Huglead is writing this post: soon"],
    ["words after them", (mark) => `${mark} Mine.`],
    ["a line after them", (mark) => `${mark}\n`],
    ["a line before them", (mark) => `Mine.\n${mark}`],
    ["another signature", (mark) => mark.replace(/[\da-f]{64}$/, "0".repeat(64))],
    ["another draft's id", (mark) => mark.replace(/: [\da-f]{8}/, ": 00000000")],
  ])("aren't %s", (_name, change) => {
    expect(isDraftMark({ link: null, text: change(newDraftMark(null)) })).toBe(false);
  });

  it("aren't those of a draft with another link", () => {
    expect(isDraftMark({ link: LINK, text: newDraftMark(null) })).toBe(false);
    expect(isDraftMark({ link: null, text: newDraftMark(LINK) })).toBe(false);
  });

  it("are found inside other words, but not in a person's own", () => {
    const mark = newDraftMark(null);

    expect([mark, `Mine. ${mark}\n`, mark.slice(0, 60)].map(hasDraftMark)).toEqual([
      true,
      true,
      true,
    ]);
    expect(hasDraftMark("Huglead is writing this post: soon")).toBe(false);
  });

  it("aren't those of another Huglead, and need a secret", () => {
    const mark = { link: null, text: newDraftMark(null) };
    env.ADAPTLYPOST_WEBHOOK_SECRET = "second-secret";
    expect(isDraftMark(mark)).toBe(false);

    env.ADAPTLYPOST_WEBHOOK_SECRET = undefined;
    expect(isDraftMark(mark)).toBe(false);
    expect(() => newDraftMark(null)).toThrow("needs the webhook's secret");
  });
});
