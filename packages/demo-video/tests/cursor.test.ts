import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { clickTime, cursorAt, type CursorStops } from "../src/kit/math/cursor";

const stops: CursorStops = [
  { at: 0, x: 1800, y: 900 },
  { at: 2, press: true, travel: 1, x: 300, y: 900 },
  { at: 4, x: 300, y: 100 },
];

describe("cursorAt", () => {
  it("waits upright at a stop", () => {
    expect(cursorAt(stops, 0.5)).toEqual({ press: 0, rotation: 0, x: 1800, y: 900 });
    expect(cursorAt(stops, 2)).toEqual({ press: 0, rotation: 0, x: 300, y: 900 });
    expect(cursorAt(stops, 9)).toEqual({ press: 0, rotation: 0, x: 300, y: 100 });
  });

  it("travels on an arc and leans into its direction, never past 60 degrees", () => {
    const middle = cursorAt(stops, 1.5);
    expect(Math.abs(middle.y - 900)).toBeGreaterThan(50);
    expect(Math.abs(middle.rotation)).toBeGreaterThan(20);

    fc.assert(
      fc.property(fc.double({ max: 5, min: 0, noNaN: true }), (seconds) => {
        expect(Math.abs(cursorAt(stops, seconds).rotation)).toBeLessThanOrEqual(60);
      }),
    );
  });

  it("goes straight when the bow is 0", () => {
    const flat: CursorStops = [stops[0], { at: 2, bow: 0, travel: 1, x: 300, y: 900 }];
    expect(cursorAt(flat, 1.4).y).toBeCloseTo(900);
  });

  it("presses once it has settled, only where asked", () => {
    expect(cursorAt(stops, clickTime({ at: 2 })).press).toBe(1);
    expect(cursorAt(stops, clickTime({ at: 4 })).press).toBe(0);
  });
});
