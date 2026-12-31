import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { locationTexts } from "../../src/lib/lead-location";

describe("locationTexts", () => {
  it.each([
    [
      "Greater Porto Metropolitan Area, Norte, Portugal",
      [
        "Greater Porto Metropolitan Area, Norte, Portugal",
        "Greater Porto Metropolitan Area, Portugal",
        "Greater Porto Metropolitan Area",
      ],
    ],
    ["Porto, Portugal", ["Porto, Portugal", "Porto"]],
    ["San Francisco  Bay\nArea", ["San Francisco Bay Area"]],
    ["Porto,", ["Porto,", "Porto"]],
  ])("drops whole parts of %j", (location, texts) => {
    expect(locationTexts(location)).toEqual(texts);
  });

  it("starts with the whole location, then only gets shorter, and never cuts a part", () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[A-Z][a-z]{0,9}$/u), { minLength: 1 }), (parts) => {
        const whole = parts.join(", ");
        const texts = locationTexts(whole);
        const lengths = texts.map(({ length }) => length);

        expect(texts[0]).toBe(whole);
        expect(new Set(lengths).size).toBe(texts.length);
        expect(lengths).toEqual(lengths.toSorted((left, right) => right - left));

        for (const text of texts) {
          expect(text.split(", ").every((part) => parts.includes(part))).toBe(true);
          expect(text.startsWith(parts[0] ?? "")).toBe(true);
        }
      }),
    );
  });
});
