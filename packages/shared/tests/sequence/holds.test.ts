import { describe, expect, it } from "vitest";
import { holdOf } from "../../src/sequence/index.js";

const NOW = Date.parse("2027-01-04T09:00:00.000Z");
const LATER = "2027-01-04T10:00:00.000Z";
const EARLIER = "2027-01-04T08:00:00.000Z";
const GOING_ON = { isEditing: false, signedOut: [], status: "running", unavailable: [] } as const;
const STEP = { at: LATER, isAsked: false, type: "visit" } as const;
const QUESTION = { at: LATER, isAsked: true, type: "email" } as const;

describe("holdOf", () => {
  it("lets a lead go on when their time comes", () => {
    expect(holdOf(STEP, GOING_ON, NOW)).toBeNull();
    expect(holdOf(QUESTION, GOING_ON, NOW)).toBeNull();
  });

  it.each([
    ["paused", { status: "paused" }],
    ["paused", { isEditing: true, signedOut: ["linkedin"], status: "paused" }],
    ["signed_out", { isEditing: true, signedOut: ["linkedin"] }],
    ["unavailable", { isEditing: true, unavailable: ["linkedin"] }],
    ["editing", { isEditing: true }],
    [null, { signedOut: ["email"], unavailable: ["email"] }],
  ] as const)("says %s in place of the time of a step for %o", (hold, state) => {
    expect(holdOf(STEP, { ...GOING_ON, ...state }, NOW)).toBe(hold);
  });

  it.each([
    [null, LATER, { status: "paused" }],
    [null, LATER, { isEditing: true }],
    ["paused", EARLIER, { status: "paused" }],
    ["editing", EARLIER, { isEditing: true }],
    ["signed_out", LATER, { signedOut: ["email"], status: "paused" }],
  ] as const)("says %s for an answer until %s with %o", (hold, at, state) => {
    expect(holdOf({ ...QUESTION, at }, { ...GOING_ON, ...state }, NOW)).toBe(hold);
  });
});
