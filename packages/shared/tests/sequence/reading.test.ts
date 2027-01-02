import type { SequenceStep, SequenceStepType } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  channelsOf,
  channelsOfTypes,
  contextAt,
  entryOf,
  linesOf,
  pathText,
  reasonAgainst,
  ROOT_LINE,
  type SequenceContext,
  stepsOfLine,
  typesOnChannel,
  violationsOf,
  walkSequence,
} from "../../src/sequence/index.js";
import {
  newConnect,
  newEmail,
  newFollowUp,
  newMessage,
  newPlainStep,
} from "../../src/sequence/new-steps.js";
import { waitFixed, waitNothing } from "../../src/sequence/waits.js";
import { anySteps } from "./any-steps.js";

const now = waitNothing();

function idsIn(steps: readonly SequenceStep[]): string[] {
  return steps.flatMap((step) => [step.id, ...("side" in step ? idsIn(step.side) : [])]);
}

describe("reading a sequence", () => {
  it("comes to every step once, the other path of a step before what follows it", () => {
    fc.assert(
      fc.property(anySteps, (steps) => {
        expect(walkSequence(steps).map(({ step }) => step.id)).toEqual(idsIn(steps));
      }),
    );
  });

  it("finds every step at its place, and the same things true there", () => {
    fc.assert(
      fc.property(anySteps, (steps) => {
        for (const entry of walkSequence(steps)) {
          expect(stepsOfLine(steps, entry.line)?.[entry.index]).toBe(entry.step);
          expect(contextAt(steps, entry)).toEqual(entry.context);
          expect(entryOf(steps, entry.step.id)).toEqual(entry);
          expect(linesOf(steps)).toContain(entry.line);
        }
      }),
    );
  });

  it("lists the main line and one for each step that people can answer", () => {
    const connect = newConnect(now, { side: [newPlainStep("withdraw", now)] });
    const message = newMessage(now);

    expect(linesOf([newPlainStep("visit", now), connect, message])).toEqual([
      ROOT_LINE,
      connect.id,
      message.id,
    ]);
    expect(stepsOfLine([connect], connect.id)).toEqual(connect.side);
  });

  it("knows no line of a step that isn't there or that nobody can answer", () => {
    const visit = newPlainStep("visit", now);

    for (const line of [visit.id, "elsewhere"]) {
      expect(stepsOfLine([visit], line)).toBeNull();
      expect(contextAt([visit], { index: 0, line })).toBeNull();
    }

    expect(entryOf([visit], "elsewhere")).toBeNull();
  });

  it("says under which answer a step hangs, and gives the first one on a negative path no timing", () => {
    const withdraw = newPlainStep("withdraw", now);
    const answered = newMessage(now);
    const message = { ...newMessage(now), side: [answered] };
    const last = newPlainStep("like", now);
    const steps = [newConnect(now, { side: [withdraw] }), message, last];

    expect(
      walkSequence(steps).map(({ hasWait, path, step }) => [step.type, path, hasWait]),
    ).toEqual([
      ["connect", null, true],
      ["withdraw", "no", false],
      ["message", "yes", true],
      ["message", "yes", true],
      ["like", "no", false],
    ]);
  });
});

describe("what may stand where", () => {
  const newLead: SequenceContext = {
    isConnected: false,
    isFollowed: false,
    isInvitationOpen: false,
    isInvited: false,
    threadId: null,
  };
  const connected = { ...newLead, isConnected: true, isFollowed: true, isInvited: true };
  const invited = { ...newLead, isInvitationOpen: true, isInvited: true };

  it.each<[SequenceStepType, SequenceContext, string | null]>([
    ["connect", newLead, null],
    ["connect", invited, "They are invited already"],
    ["connect", connected, "They are connected here"],
    ["message", newLead, "Only after they accept"],
    ["message", connected, null],
    ["follow", newLead, null],
    ["follow", { ...newLead, isFollowed: true }, "They are followed already"],
    ["follow", connected, "Connecting follows them already"],
    ["withdraw", newLead, "Only where an invitation is open"],
    ["withdraw", invited, null],
    ["followup", newLead, "Only after an email"],
    ["followup", { ...newLead, threadId: "email-1" }, null],
    ["visit", connected, null],
    ["like", newLead, null],
    ["comment", newLead, null],
    ["email", connected, null],
  ])("answers for %s", (type, context, reason) => {
    expect(reasonAgainst(type, context)).toBe(reason);
  });

  it("finds every step that can't stand where it is", () => {
    const early = newMessage(now);
    const second = newConnect(now);
    const twice = newPlainStep("withdraw", now);
    const steps = [
      early,
      newPlainStep("follow", now),
      newConnect(now, { side: [newPlainStep("withdraw", now), twice, second] }),
      newMessage(now),
      newEmail(now),
      newFollowUp(now),
    ];

    expect(violationsOf(steps)).toEqual([
      { id: early.id, reason: "Only after they accept", type: "message" },
      { id: twice.id, reason: "Only where an invitation is open", type: "withdraw" },
      { id: second.id, reason: "They are invited already", type: "connect" },
    ]);
  });
});

describe("the words of a sequence", () => {
  it("names both paths of a step", () => {
    const connect = newConnect(now);
    const message = newMessage(now, 1);

    expect([pathText(connect, "yes"), pathText(connect, "no")]).toEqual([
      "Accepted",
      "Not accepted after 7 days",
    ]);
    expect([pathText(message, "yes"), pathText(message, "no")]).toEqual([
      "Replied",
      "Not replied after 1 day",
    ]);
  });

  it("names LinkedIn before email, wherever they come in", () => {
    const email = { ...newEmail(now), side: [newPlainStep("visit", waitFixed(1))] };

    expect(channelsOf([email])).toEqual(["linkedin", "email"]);
    expect(channelsOf([newEmail(now)])).toEqual(["email"]);
    expect(channelsOf([])).toEqual([]);
    expect(channelsOfTypes(["followup", "email", "like"])).toEqual(["linkedin", "email"]);
    expect(typesOnChannel("email")).toEqual(["email", "followup"]);
  });
});
