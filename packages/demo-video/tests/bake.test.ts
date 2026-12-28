import { describe, expect, it } from "vitest";
import { bake } from "../src/kit/math/bake";

interface Ball {
  height: number;
  speed: number;
}

const GRAVITY = -9.8;

function fall({ height, speed }: Ball, delta: number): Ball {
  const next = speed + GRAVITY * delta;
  return { height: height + next * delta, speed: next };
}

describe("bake", () => {
  it("returns one state per frame, the first one untouched", () => {
    const initial = { height: 10, speed: 0 };
    const states = bake({ fps: 30, frames: 31, initial, step: fall });
    expect(states).toHaveLength(31);
    expect(states[0]).toBe(initial);
  });

  it("follows the physics closely after one second", () => {
    const options = { fps: 30, frames: 31, initial: { height: 10, speed: 0 }, step: fall };
    expect(bake({ ...options, substeps: 32 }).at(-1)?.height).toBeCloseTo(5.1, 1);
  });

  it("passes the running time to the step", () => {
    const states = bake({
      fps: 10,
      frames: 3,
      initial: 0,
      step: (_state, _delta, seconds) => seconds,
      substeps: 2,
    });
    expect(states[0]).toBe(0);
    expect(states[1]).toBeCloseTo(0.1);
    expect(states[2]).toBeCloseTo(0.2);
  });
});
