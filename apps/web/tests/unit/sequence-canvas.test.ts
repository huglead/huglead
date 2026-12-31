import { describe, expect, it } from "vitest";
import { canvasPlane, firstView } from "../../src/lib/sequence-canvas";

const SIZE = { height: 800, width: 1000 };

describe("canvasPlane", () => {
  it("has room around the steps, so that every card can be moved to anywhere", () => {
    expect(canvasPlane(SIZE, { height: 1000, left: -300, right: 200 })).toEqual({
      axis: 900,
      height: 1880,
      top: 400,
      width: 1700,
    });
  });

  it("lets a short sequence stand at the top too", () => {
    const { height, top } = canvasPlane(SIZE, { height: 100, left: -124, right: 124 });

    expect(height - top).toBe(SIZE.height);
  });
});

describe("firstView", () => {
  it("has New lead in the middle of the top", () => {
    expect(firstView(SIZE)).toEqual({ left: -500, top: -28 });
  });
});
