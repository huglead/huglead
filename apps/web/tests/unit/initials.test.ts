import { describe, expect, it } from "vitest";
import { firstLetterOf, initialsOf } from "../../src/lib/initials";

describe("initialsOf", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("ada  lovelace king")).toBe("AL");
  });

  it("takes the first two letters of a single word", () => {
    expect(initialsOf("  grace ")).toBe("GR");
  });

  it.each([
    ["🚀 Bob", "BO"],
    ["Sam 🚀 (Hollis)", "SH"],
    ["_anna_k", "AN"],
  ])("skips what is no letter or digit in %s", (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it.each(["   ", "🚀"])("falls back to a question mark for %j", (name) => {
    expect(initialsOf(name)).toBe("?");
  });
});

describe("firstLetterOf", () => {
  it.each([
    ["ada lovelace", "A"],
    ["  (élan) studio", "É"],
    ["🚀 rocket", "R"],
    ["42 north", "4"],
    ["—", "?"],
  ])("takes the first letter or digit of %s", (name, letter) => {
    expect(firstLetterOf(name)).toBe(letter);
  });
});
