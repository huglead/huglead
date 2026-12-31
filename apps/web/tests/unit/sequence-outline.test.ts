import { ROOT_LINE, templateSteps } from "@huglead/shared/sequence";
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

  it("counts who is at each step and at the end of each path, once it runs", () => {
    const steps = templateSteps("direct").slice(0, 1);
    const [connect] = steps;
    const line = connect?.id ?? "";
    const people = { ends: { [line]: 1200, [ROOT_LINE]: 3 }, steps: { [line]: 1 } };

    expect(linesOf(outlineSequence(steps, people))).toEqual([
      [
        "Connect, Right away, 1 person here",
        [expect.stringMatching(/^Not accepted.*1,200 finished$/)],
      ],
      "Accepted: 3 finished",
    ]);
    expect(linesOf(outlineSequence(steps, { ends: {}, steps: {} }))).toEqual([
      ["Connect, Right away, 0 people here", [expect.stringMatching(/ 0 finished$/)]],
      "Accepted: 0 finished",
    ]);
  });
});
