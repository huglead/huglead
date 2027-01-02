import { templateSteps } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import { type OutlineStep, outlineSequence } from "../../src/lib/sequence-outline";

type Line = string | [string, Line[]];

function linesOf(steps: readonly OutlineStep[]): Line[] {
  return steps.map(({ path, side, text }) => {
    const line = path === null ? text : `${path}: ${text}`;
    return side.length === 0 ? line : [line, linesOf(side)];
  });
}

describe("outlineSequence", () => {
  it("tells each step with its path and its timing, and the other path inside its step", () => {
    expect(linesOf(outlineSequence(templateSteps("warm")))).toEqual([
      "Visit profile, Right away",
      "Like a post, 1 day",
      ["Connect, 1\u20132 days", ["Not accepted after 7 days: Withdraw invitation"]],
      "Accepted: Message, 1 day",
      "Not replied after 3 days: Email",
    ]);
  });
});
