import type { LeadStepOver } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { entryOf, ROOT_LINE } from "@huglead/shared/sequence";
import { afterEach, describe, expect, it, vi } from "vitest";
import { arrivalsOf, nextStopOf, positionAt } from "../../../../src/engine/sequences/advance.js";
import { addStep, idAt, waitOf } from "../../../helpers/sequence-steps.js";

const connect = addStep([], "connect");
const withLike = addStep(connect.steps, "like", { line: connect.id, wait: waitOf(1, "hours") });
const withWithdraw = addStep(withLike.steps, "withdraw", { line: connect.id });
const { id: visitId, steps } = addStep(withWithdraw.steps, "visit");

function over(stepId: string, change: Partial<LeadStepOver> = {}): LeadStepOver {
  return {
    answer: null,
    id: "lead-step-1",
    leadId: "lead-1",
    skippedFor: null,
    state: "done",
    stepId,
    ...change,
  };
}

function nextOf(...input: Parameters<typeof over>) {
  const { acceptedStepId, stop } = nextStopOf(steps, over(...input));
  return { acceptedStepId, next: stop?.entry?.step.id ?? null };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("where a lead goes next", () => {
  it.each([
    ["accepted", { answer: "accepted" }, visitId],
    ["is known already", { state: "known" }, visitId],
    ["replied", { answer: "replied" }, visitId],
    ["didn't answer", { answer: "expired" }, withLike.id],
    ["can't be invited", { skippedFor: "not_invitable", state: "skipped" }, withLike.id],
  ] as const)("follows the invitation of somebody who %s", (_what, change, next) => {
    expect(nextOf(connect.id, change)).toEqual({ acceptedStepId: null, next });
  });

  it("is the next step of the same path, or its end", () => {
    expect(nextOf(withLike.id)).toEqual({ acceptedStepId: null, next: withWithdraw.id });
    expect(nextOf(withWithdraw.id)).toEqual({ acceptedStepId: null, next: null });
    expect(nextOf(visitId, { skippedFor: "no_profile", state: "skipped" })).toEqual({
      acceptedStepId: null,
      next: null,
    });
  });

  it("is Accepted for somebody who turns out to be connected on the other path", () => {
    expect(nextOf(withWithdraw.id, { skippedFor: "connected", state: "skipped" })).toEqual({
      acceptedStepId: connect.id,
      next: visitId,
    });
  });

  it("stays the next step when there was no invitation to accept", () => {
    const { steps: visits } = addStep(addStep([], "visit").steps, "like");

    expect(
      nextStopOf(visits, over(idAt(visits, 0), { skippedFor: "connected", state: "skipped" })),
    ).toMatchObject({ acceptedStepId: null, stop: { entry: { step: { id: idAt(visits, 1) } } } });
  });

  it("is nowhere from a step that is gone", () => {
    expect(nextStopOf(steps, over("gone"))).toEqual({ acceptedStepId: null, stop: null });
  });
});

describe("positionAt", () => {
  it("finishes a path as done, and as declined where nobody accepted", () => {
    expect(positionAt({ entry: null, isDeclined: false, line: ROOT_LINE })).toEqual({
      endLine: ROOT_LINE,
      outcome: "done",
      stepId: null,
    });
    expect(positionAt({ entry: null, isDeclined: true, line: connect.id })).toEqual({
      endLine: connect.id,
      outcome: "declined",
      stepId: null,
    });
    expect(
      positionAt({ entry: entryOf(steps, visitId), isDeclined: false, line: ROOT_LINE }),
    ).toEqual({ endLine: null, outcome: null, stepId: visitId });
  });
});

describe("arrivalsOf", () => {
  const arrivedAt = new Date("2026-12-28T12:00:00.000Z");

  it("draws a random wait once, and waits for it", () => {
    const wait = { kind: "random", max: 2, min: 1, n: 1, unit: "days" } as const;
    const { id, steps: waiting } = addStep([], "visit", { wait });
    vi.spyOn(Math, "random").mockReturnValue(0.25);

    expect(
      arrivalsOf([{ entry: entryOf(waiting, id), from: id, leadId: "lead-1" }], arrivedAt),
    ).toEqual([
      {
        arrivedAt,
        from: id,
        leadId: "lead-1",
        stepId: id,
        type: "visit",
        wait,
        waitsUntil: new Date(arrivedAt.getTime() + 1.25 * time.ONE_DAY),
      },
    ]);
  });

  it("waits for nothing right behind Not accepted, and is nobody at the end", () => {
    const entry = entryOf(steps, withLike.id);

    expect(entry?.hasWait).toBe(false);
    expect(arrivalsOf([{ entry, from: connect.id, leadId: "lead-1" }], arrivedAt)).toMatchObject([
      { wait: null, waitsUntil: arrivedAt },
    ]);
    expect(arrivalsOf([{ entry: null, from: connect.id, leadId: "lead-1" }], arrivedAt)).toEqual(
      [],
    );
  });
});
