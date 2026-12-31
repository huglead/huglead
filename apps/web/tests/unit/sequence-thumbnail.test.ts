import { templateSteps } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import { sequenceThumbnail } from "../../src/lib/sequence-thumbnail";

function placesOf(steps: Parameters<typeof sequenceThumbnail>[0]) {
  const { tiles, ...thumbnail } = sequenceThumbnail(steps);
  return { ...thumbnail, tiles: tiles.map(({ type, x, y }) => [type, x, y]) };
}

describe("sequenceThumbnail", () => {
  it("puts the main path in one line, and the other path below it", () => {
    expect(placesOf(templateSteps("warm"))).toEqual({
      height: 51,
      path: "M11 11h32M43 11h32M75 11h32M75 11v21q0 8 8 8h24M107 11h32",
      tiles: [
        ["visit", 0, 0],
        ["like", 32, 0],
        ["connect", 64, 0],
        ["withdraw", 96, 29],
        ["message", 96, 0],
        ["email", 128, 0],
      ],
      width: 150,
    });
  });

  it("is empty without steps", () => {
    expect(sequenceThumbnail([])).toEqual({ height: 0, path: "", tiles: [], width: 0 });
  });
});
