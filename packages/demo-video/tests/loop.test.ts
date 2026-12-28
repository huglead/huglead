import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loopFade, loopWave } from "../src/kit/math/loop";

const duration = fc.double({ max: 30, min: 1, noNaN: true });

describe("loopWave", () => {
  it("has the same value at both ends of the loop", () => {
    fc.assert(
      fc.property(
        duration,
        fc.integer({ max: 9, min: 1 }),
        fc.double({ max: 1, min: 0, noNaN: true }),
        (seconds, cycles, phase) => {
          const options = { cycles, phase };
          expect(loopWave(seconds, seconds, options)).toBeCloseTo(loopWave(0, seconds, options), 6);
        },
      ),
    );
  });

  it("starts at rest by default", () => {
    expect(loopWave(0, 8)).toBe(0);
    expect(loopWave(2, 8)).toBeCloseTo(1);
  });
});

describe("loopFade", () => {
  it("is empty at both ends and full in between", () => {
    fc.assert(
      fc.property(fc.double({ max: 30, min: 3, noNaN: true }), (seconds) => {
        expect(loopFade(0, seconds)).toBe(0);
        expect(loopFade(seconds, seconds)).toBe(0);
        expect(loopFade(seconds / 2, seconds)).toBe(1);
      }),
    );
  });

  it("stays empty for the asked time before the loop point", () => {
    expect(loopFade(9.75, 10, { empty: 0.3, fade: 0.4 })).toBe(0);
    expect(loopFade(9.2, 10, { empty: 0.3, fade: 0.4 })).toBe(1);
  });
});
