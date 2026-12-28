import type { LivingRangeFps } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { PaceMeter, SpeedGuard, type SpeedVerdict } from "../../src/components/living-range/speed";

const SECOND = 1000;
const SMOOTH_MS = SECOND / 60;
/** What a screen capped at 30 frames a second measures. */
const CAPPED_MS = 33.4;
const LOWEST = 6;

const RANGES: Readonly<Record<Exclude<LivingRangeFps, "none">, readonly [number, number]>> = {
  "30_45": [30, 45],
  "45_55": [45, 55],
  "55_plus": [55, Number.POSITIVE_INFINITY],
  under_30: [0, 30],
};

/** A guard whose first pictures took so long that it starts at the lowest quality. */
function guardAtLowest(): SpeedGuard {
  const guard = new SpeedGuard();

  guard.startFrom(70);
  guard.startFrom(70);
  expect(guard.level).toBe(LOWEST);

  return guard;
}

function run(guard: SpeedGuard, gaps: readonly number[]): SpeedVerdict[] {
  return gaps.map((gap) => guard.frame(gap));
}

function steady(frames: number, gap: number): number[] {
  return Array.from({ length: frames }, () => gap);
}

/** A steady pace with one frame that takes much longer. */
function hitch(gap: number): fc.Arbitrary<number[]> {
  return fc
    .record({
      at: fc.integer({ max: 299, min: 0 }),
      long: fc.double({ max: 60 * SECOND, min: 200, noNaN: true }),
    })
    .map(({ at, long }) => steady(300, gap).with(at, long));
}

describe("SpeedGuard", () => {
  it("never lowers the quality at a steady 60 frames a second", () => {
    const guard = new SpeedGuard();

    expect(new Set(run(guard, steady(3600, SMOOTH_MS)))).toEqual(new Set(["keep"]));
    expect(guard.level).toBe(0);
  });

  it("keeps a screen capped at 30 frames a second live, and gives it the sharp picture back for good", () => {
    const guard = new SpeedGuard();
    const verdicts = run(guard, steady(1800, CAPPED_MS)).filter((verdict) => verdict !== "keep");

    expect(verdicts, "one try with fewer pixels, and back").toEqual(["changed", "changed"]);
    expect(guard.level).toBe(0);
    expect(run(guardAtLowest(), steady(1800, CAPPED_MS))).not.toContain("stop");
  });

  it("gives up under 30 frames a second, and not before it has tried the lowest quality", () => {
    fc.assert(
      fc.property(fc.double({ max: 400, min: 36, noNaN: true }), (gap) => {
        const guard = new SpeedGuard();
        const verdicts = run(guard, steady(300, gap));

        expect(verdicts).toContain("stop");
        expect(guard.level).toBe(LOWEST);
      }),
    );
  });

  it("doesn't mind one long frame, at any time and quality", () => {
    fc.assert(
      fc.property(hitch(SMOOTH_MS), (gaps) => {
        expect(run(new SpeedGuard(), gaps)).toEqual(steady(300, SMOOTH_MS).map(() => "keep"));
        expect(run(guardAtLowest(), gaps)).toEqual(steady(300, SMOOTH_MS).map(() => "keep"));
      }),
    );
    fc.assert(
      fc.property(hitch(CAPPED_MS), (gaps) => {
        expect(run(new SpeedGuard(), gaps)).not.toContain("stop");
        expect(run(guardAtLowest(), gaps)).not.toContain("stop");
      }),
    );
  });

  it("decides on the first pictures after a few of them, however long they take", () => {
    fc.assert(
      fc.property(fc.double({ max: 500, min: 0, noNaN: true }), (drawMs) => {
        const guard = new SpeedGuard();
        const verdicts = Array.from({ length: LOWEST + 1 }, () => guard.startFrom(drawMs));

        expect(verdicts.at(-1)).toBe(drawMs > 80 ? "stop" : "keep");
      }),
    );
  });
});

describe("PaceMeter", () => {
  it("tells the average of all frames after the warm-up", () => {
    fc.assert(
      fc.property(fc.integer({ max: 90, min: 11 }), (fps) => {
        const meter = new PaceMeter(vi.fn());

        steady(30, 90).forEach((gap) => meter.frame(gap));
        expect(meter.fps).toBe("none");

        steady(60, SECOND / fps).forEach((gap) => meter.frame(gap));

        const [from, to] = meter.fps === "none" ? [0, 0] : RANGES[meter.fps];

        expect(fps).toBeGreaterThanOrEqual(from);
        expect(fps).toBeLessThan(to);
      }),
    );
  });

  it("has seen enough after 10 s in view", () => {
    const onEnough = vi.fn();
    const meter = new PaceMeter(onEnough);

    steady(598, SMOOTH_MS).forEach((gap) => meter.frame(gap));
    expect(onEnough).not.toHaveBeenCalled();

    steady(4, SMOOTH_MS).forEach((gap) => meter.frame(gap));
    expect(onEnough).toHaveBeenCalled();
  });

  it("leaves a scene under 30 frames a second to the guard, unless it goes out of sight", () => {
    const onEnough = vi.fn();
    const meter = new PaceMeter(onEnough);

    steady(200, 70).forEach((gap) => meter.frame(gap));
    expect(onEnough).not.toHaveBeenCalled();

    meter.leave();
    expect(onEnough).toHaveBeenCalledOnce();
    expect(meter.fps).toBe("under_30");
  });

  it("tells a scene that stays live a little under 30 frames a second after 20 s", () => {
    const gap = 34.5;
    const guard = new SpeedGuard();
    const onEnough = vi.fn();
    const meter = new PaceMeter(onEnough);
    let frames = 0;

    while (onEnough.mock.calls.length === 0 && frames < 2000) {
      expect(guard.frame(gap)).not.toBe("stop");
      meter.frame(gap);
      frames++;
    }

    expect(frames).toBe(Math.ceil((20 * SECOND) / gap));
    expect(meter.fps).toBe("under_30");
  });

  it("never tells a scene as live that the guard gives up", () => {
    fc.assert(
      fc.property(fc.double({ max: 400, min: 35.4, noNaN: true }), (gap) => {
        const guard = new SpeedGuard();
        const onEnough = vi.fn();
        const meter = new PaceMeter(onEnough);

        for (let i = 0; i < 2000 && guard.frame(gap) !== "stop"; i++) {
          meter.frame(gap);
        }

        expect(onEnough).not.toHaveBeenCalled();
      }),
    );
  });

  it("doesn't tell a scene that was left before 60 frames", () => {
    const onEnough = vi.fn();
    const meter = new PaceMeter(onEnough);

    steady(59, SMOOTH_MS).forEach((gap) => meter.frame(gap));
    meter.leave();
    expect(onEnough).not.toHaveBeenCalled();

    meter.frame(SMOOTH_MS);
    meter.leave();
    expect(onEnough).toHaveBeenCalledOnce();
  });
});
