import type { SequenceStep } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  firstStop,
  isBehindReply,
  isSplitStep,
  openInvitationOf,
  ROOT_LINE,
  sidePathOf,
  splitOf,
  stopBehind,
  walkSequence,
  type SequencePath,
  type SequenceStop,
} from "../../src/sequence/index.js";
import { newConnect, newEmail, newMessage, newPlainStep } from "../../src/sequence/new-steps.js";
import { waitFixed } from "../../src/sequence/waits.js";
import { anySteps } from "./any-steps.js";

const wait = waitFixed(1);

function pathsOf(step: SequenceStep): SequencePath[] {
  return isSplitStep(step) ? [splitOf(step).main, sidePathOf(step)] : ["yes"];
}

function stopsFrom(steps: readonly SequenceStep[], stop: SequenceStop | null): SequenceStop[] {
  const step = stop?.entry?.step;
  const behind =
    step === undefined
      ? []
      : pathsOf(step).flatMap((path) => stopsFrom(steps, stopBehind(steps, step.id, path)));

  return stop === null ? [] : [stop, ...behind];
}

describe("following a lead through a sequence", () => {
  it("comes to every step once, and to an end of every path", () => {
    fc.assert(
      fc.property(anySteps, (steps) => {
        const stops = stopsFrom(steps, firstStop(steps));
        const entries = walkSequence(steps);
        const splits = entries.filter(({ step }) => isSplitStep(step));

        expect(stops.flatMap(({ entry }) => entry?.step.id ?? []).toSorted()).toEqual(
          entries.map(({ step }) => step.id).toSorted(),
        );
        expect(stops.flatMap(({ entry, line }) => (entry === null ? line : [])).toSorted()).toEqual(
          [ROOT_LINE, ...splits.map(({ step }) => step.id)].toSorted(),
        );
      }),
    );
  });

  it("goes on in the same line on the main path, and aside on the other", () => {
    const withdraw = newPlainStep("withdraw", wait);
    const connect = newConnect(wait, { side: [withdraw] });
    const message = newMessage(wait);
    const steps = [connect, message];

    expect(firstStop(steps)).toMatchObject({ entry: { step: connect }, line: ROOT_LINE });
    expect(stopBehind(steps, connect.id, "yes")).toMatchObject({
      entry: { step: message },
      line: ROOT_LINE,
    });
    expect(stopBehind(steps, connect.id, "no")).toMatchObject({
      entry: { step: withdraw },
      line: connect.id,
    });
    expect(stopBehind(steps, withdraw.id, "yes")).toEqual({
      entry: null,
      isDeclined: true,
      line: connect.id,
    });
    expect(stopBehind(steps, message.id, "yes")).toEqual({
      entry: null,
      isDeclined: false,
      line: message.id,
    });
  });

  it("ends a sequence without steps at once, and knows nothing behind a step that is gone", () => {
    expect(firstStop([])).toEqual({ entry: null, isDeclined: false, line: ROOT_LINE });
    expect(stopBehind([newMessage(wait)], "gone", "yes")).toBeNull();
  });
});

describe("what lies above a step", () => {
  it("tells a step that only somebody who replied comes to", () => {
    const thanked = newPlainStep("like", wait);
    const reminded = newPlainStep("visit", wait);
    const accepted = { ...newMessage(wait), side: [thanked] };
    const steps = [newConnect(wait, { side: [reminded] }), accepted];

    expect(isBehindReply(steps, thanked.id)).toBe(true);
    expect([reminded.id, accepted.id, "gone"].map((id) => isBehindReply(steps, id))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("finds the invitation that is still open", () => {
    const withdraw = newPlainStep("withdraw", wait);
    const connect = newConnect(wait, { side: [{ ...newEmail(wait), side: [withdraw] }] });
    const alone = newPlainStep("withdraw", wait);
    const steps = [connect, alone];

    expect(openInvitationOf(steps, withdraw.id)?.id).toBe(connect.id);
    expect(openInvitationOf(steps, alone.id)).toBeNull();
  });
});
