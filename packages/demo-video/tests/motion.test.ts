import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  beat,
  checkedHold,
  ease,
  hold,
  lerp,
  pressAt,
  pressStyle,
  progress,
  revealStyle,
  springAt,
  staggerAt,
} from "../src/kit/math/motion";

const REST = "translateY(0px) scale(1)";

describe("progress", () => {
  it("stays at 0 before its start and at 1 after its end", () => {
    expect(progress(0.9, { at: 1, duration: 0.5 })).toBe(0);
    expect(progress(1.5, { at: 1, duration: 0.5 })).toBe(1);
  });

  it("never runs backwards on any preset curve", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.values(ease)),
        fc.double({ max: 1, min: 0, noNaN: true }),
        fc.double({ max: 1, min: 0, noNaN: true }),
        (easing, a, b) => {
          const [early, late] = a < b ? [a, b] : [b, a];
          const options = { at: 0, duration: 1, easing };
          expect(progress(late, options)).toBeGreaterThanOrEqual(progress(early, options) - 1e-6);
        },
      ),
    );
  });

  it("uses the entrance preset by default", () => {
    expect(progress(beat.enter / 2)).toBeGreaterThan(0.8);
    expect(progress(beat.enter)).toBe(1);
  });
});

describe("springAt", () => {
  it("rests at 0 before it starts and settles at 1", () => {
    expect(springAt(0.5, 1, "panel")).toBe(0);
    expect(springAt(4, 1, "panel")).toBeCloseTo(1, 2);
  });

  it("bounces for physical things only", () => {
    const peak = (preset: "panel" | "physical") =>
      Math.max(...Array.from({ length: 120 }, (_, index) => springAt(index / 60, 0, preset)));

    expect(peak("physical")).toBeGreaterThan(1.05);
    expect(peak("panel")).toBeLessThan(1.01);
  });
});

describe("staggerAt", () => {
  it("is quick for a short list and slower for a long run", () => {
    expect(staggerAt(1, 2, 6)).toBeCloseTo(1.11);
    expect(staggerAt(1, 2, 7)).toBeCloseTo(1.28);
  });
});

describe("revealStyle", () => {
  it("ends exactly at rest", () => {
    expect(revealStyle(1)).toEqual({ filter: undefined, opacity: 1, transform: REST });
  });

  it("starts lower, smaller, soft and invisible", () => {
    expect(revealStyle(0, { blur: 4, rise: 12, scale: 0.9 })).toEqual({
      filter: "blur(4px)",
      opacity: 0,
      transform: "translateY(12px) scale(0.9)",
    });
  });

  it("skips the filter when no blur is asked for", () => {
    expect(revealStyle(0.5, { blur: 0 }).filter).toBeUndefined();
  });
});

describe("press", () => {
  it("is deepest at the click and gone after it", () => {
    expect(pressAt(2, 2)).toBe(1);
    expect(pressAt(2 + beat.press, 2)).toBe(0);
    expect(pressStyle(pressAt(2, 2))).toEqual({ opacity: 0.75, transform: "scale(0.94)" });
  });
});

describe("lerp", () => {
  it("returns its ends", () => {
    expect(lerp(3, 9, 0)).toBe(3);
    expect(lerp(3, 9, 1)).toBe(9);
  });
});

describe("hold", () => {
  it("gives ten words 3.6 s", () => {
    expect(hold(10)).toBeCloseTo(3.63, 2);
  });

  it("accepts a long enough hold and refuses a short one", () => {
    expect(checkedHold("What can replace it?", 2)).toBe(2);
    expect(checkedHold("", 0.3)).toBe(0.3);
    expect(() => checkedHold("What can replace it?", 1)).toThrow("needs 1.6 s");
  });
});
