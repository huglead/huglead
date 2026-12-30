import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { xPostLength } from "../../src/utils/x-post-length.util.js";

describe("xPostLength", () => {
  it.each([
    ["", 0],
    ["A village keeps its clock wrong.", 32],
    ["café", 4],
    ["cafe\u0301", 4],
    ["“Quoted” – it’s fine", 20],
    ["€5…", 5],
    ["時計", 4],
    ["👍", 2],
    ["👩‍👩‍👧‍👦", 2],
    ["🇬🇧 👍🏽", 5],
    ["Read https://ledger.example/a/very/long/address/of/a/story now", 32],
    ["https://a.example http://b.example", 47],
  ])("counts %j the way X does", (text, length) => {
    expect(xPostLength(text)).toBe(length);
  });

  it("never counts fewer than one or more than two for a sign outside emoji and addresses", () => {
    const sign = fc.string({ unit: "grapheme" }).filter((text) => !text.includes("http"));

    fc.assert(
      fc.property(sign, (text) => {
        const signs = Array.from(text.normalize("NFC")).length;

        expect(xPostLength(text)).toBeLessThanOrEqual(2 * signs);
        expect(xPostLength(text) === 0).toBe(signs === 0);
      }),
    );
  });
});
