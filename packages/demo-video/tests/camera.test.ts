import { describe, expect, it } from "vitest";
import { cameraAt, sharpnessAt, type CameraShots } from "../src/kit/math/camera";

const shots: CameraShots = [
  { at: 0, focus: "post", x: 100, y: 200 },
  { at: 2, move: 1, tilt: { x: 16, y: -20, z: 5 }, x: 500, y: 400, zoom: 4 },
  { at: 2.5, focus: "app", move: 1, x: 900, y: 400, zoom: 1 },
  { at: 5, move: 0, x: 0, y: 0 },
];

describe("cameraAt", () => {
  it("holds the first shot flat until the second one starts", () => {
    const start = { tiltX: 0, tiltY: 0, tiltZ: 0, x: 100, y: 200, zoom: 1 };
    expect(cameraAt(shots, 0)).toEqual(start);
    expect(cameraAt(shots, 2)).toEqual(start);
  });

  it("arrives on the shot, tilt included", () => {
    const tilted: CameraShots = [
      { at: 0, x: 0, y: 0 },
      { at: 1, tilt: { x: 16, y: -20, z: 5 }, x: 500, y: 400, zoom: 4 },
    ];
    const pose = cameraAt(tilted, 3);
    expect(pose).toMatchObject({ tiltX: 16, tiltY: -20, tiltZ: 5, x: 500, y: 400 });
    expect(pose.zoom).toBeCloseTo(4);
  });

  it("takes over an unfinished move without a jump", () => {
    const before = cameraAt(shots, 2.4999);
    const after = cameraAt(shots, 2.5001);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.zoom).toBeCloseTo(before.zoom, 1);
    expect(before.zoom).toBeGreaterThan(1.5);
  });

  it("cuts when the move takes no time", () => {
    expect(cameraAt(shots, 4.999).x).toBe(900);
    expect(cameraAt(shots, 5).x).toBe(0);
  });
});

describe("sharpnessAt", () => {
  it("keeps only the focused layer sharp", () => {
    expect(sharpnessAt(shots, 0, "post")).toBe(1);
    expect(sharpnessAt(shots, 0, "app")).toBe(0);
    expect(sharpnessAt(shots, 4, "post")).toBe(0);
    expect(sharpnessAt(shots, 4, "app")).toBe(1);
  });

  it("keeps everything sharp when a shot names no focus", () => {
    expect(sharpnessAt(shots, 6, "post")).toBe(1);
  });
});
