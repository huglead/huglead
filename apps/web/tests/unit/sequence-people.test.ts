import type { PeopleGroupDto } from "@huglead/shared/dtos";
import { templateSteps } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import {
  EVERYBODY,
  groupName,
  joinedPeople,
  placeKey,
  placeOfLead,
  stepTypeAt,
} from "../../src/lib/sequence-people";
import { leadInSequenceFixture, personFixture } from "../support/sequence-fixture";

const STEP_ID = "0b0b1b7e-0c0b-4a55-9d3b-7b1f5c2d9e10";

describe("the places of a sequence", () => {
  it("has a key of its own for every place", () => {
    expect([EVERYBODY, { end: STEP_ID }, { step: STEP_ID }].map(placeKey)).toEqual([
      "all:true",
      `end:${STEP_ID}`,
      `step:${STEP_ID}`,
    ]);
  });

  it("finds a lead on their step, also once it was stopped there, or at their end", () => {
    const lead = leadInSequenceFixture({ stepId: STEP_ID });

    expect(placeOfLead(lead)).toEqual({ step: STEP_ID });
    expect(placeOfLead({ ...lead, outcome: "stopped" })).toEqual({ step: STEP_ID });
    expect(placeOfLead({ ...lead, endLine: "root", outcome: "done", stepId: null })).toEqual({
      end: "root",
    });
    expect(placeOfLead({ ...lead, stepId: null })).toEqual(EVERYBODY);
  });

  it("knows what a step does", () => {
    const steps = templateSteps("warm");
    const [visit] = steps;

    expect(stepTypeAt(steps, { step: visit?.id ?? "" })).toBe("visit");
    expect(stepTypeAt(steps, { step: STEP_ID })).toBeNull();
    expect(stepTypeAt(steps, EVERYBODY)).toBeNull();
  });
});

describe("groupName", () => {
  it.each([
    ["next", "connect", false, "Up next"],
    ["next", "connect", true, null],
    ["waiting", "connect", true, "Waiting for an answer"],
    ["waiting", "email", true, "Waiting for a reply"],
    ["skipped", "email", true, "Skipped"],
    ["stopped", "email", true, "Stopped"],
    ["quiet", null, true, "No reply"],
    ["declined", null, false, "Not accepted"],
    ["done", null, false, "Finished"],
    ["everybody", null, true, null],
  ] as const)("calls %s on %s (alone: %s) %j", (group, type, isAlone, name) => {
    expect(groupName(group, type, isAlone)).toBe(name);
  });
});

describe("joinedPeople", () => {
  it("lists nobody twice who moved on between two pages", () => {
    const people: PeopleGroupDto["people"] = ["1", "2", "3"].map((id) => ({
      ...personFixture({ id }),
      at: null,
    }));

    expect(joinedPeople([people.slice(0, 2), people.slice(1)]).map(({ id }) => id)).toEqual([
      "1",
      "2",
      "3",
    ]);
  });
});
