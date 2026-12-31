import type { SequenceStep } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  sequenceLimits,
  SequenceStepsSchema,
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
import { waitBetween, waitFixed, waitNothing } from "../../src/sequence/waits.js";
import { anySteps } from "./any-steps.js";

const now = waitNothing();
const { MAX_HTML_LENGTH, MAX_STEPS, MAX_TEXT_LENGTH } = sequenceLimits;

function visits(count: number): SequenceStep[] {
  return Array.from({ length: count }, () => newPlainStep("visit", now));
}

function emailWith(html: string) {
  return { ...newEmail(now), format: "html" as const, html };
}

const visit = newPlainStep("visit", now);

describe("SequenceStepsSchema", () => {
  it("takes every sequence that breaks no rule, and no other", () => {
    fc.assert(
      fc.property(anySteps, (steps) => {
        fc.pre(walkSequence(steps).length <= MAX_STEPS);

        expect(SequenceStepsSchema.safeParse(steps).success).toBe(violationsOf(steps).length === 0);
      }),
    );
  });

  it("takes a text that is somewhat too long, so it can be shortened", () => {
    const text = "a".repeat(MAX_TEXT_LENGTH.email + 1);

    expect(SequenceStepsSchema.safeParse([{ ...newEmail(now), text }]).success).toBe(true);
  });

  it.each<[string, unknown, string]>([
    ["41 steps", visits(MAX_STEPS + 1), "at most 40 steps"],
    [
      "more than 500 KB",
      Array.from({ length: 11 }, () => emailWith("a".repeat(MAX_HTML_LENGTH))),
      "at most 500000 bytes",
    ],
    ["two steps with one id", [visit, visit], "an id of its own"],
    ["a note far above its limit", [{ ...newConnect(now), text: "a".repeat(1001) }], "too long"],
    [
      "a comment far above its limit",
      [{ ...newPlainStep("comment", now), text: "a".repeat(5001) }],
      "too long",
    ],
    ["an email far above its limit", [{ ...newEmail(now), text: "a".repeat(10_001) }], "too long"],
    ["a subject far above its limit", [{ ...newEmail(now), subject: "a".repeat(501) }], "too long"],
    [
      "a follow-up far above its limit",
      [newEmail(now), { ...newFollowUp(now), text: "a".repeat(10_001) }],
      "too long",
    ],
    [
      "a message far above its limit",
      [newConnect(now), { ...newMessage(now), text: "a".repeat(5001) }],
      "too long",
    ],
    ["too much HTML", [emailWith("a".repeat(MAX_HTML_LENGTH + 1))], "too much HTML"],
    ["a wait of 61 days", [newPlainStep("visit", waitFixed(61))], "an impossible time"],
    [
      "a random wait of 48 hours",
      [newPlainStep("visit", waitBetween(1, 48, "hours"))],
      "an impossible time",
    ],
    [
      "a random wait with its ends swapped",
      [newPlainStep("visit", waitBetween(3, 2))],
      "an impossible time",
    ],
    ["31 days for an answer", [newConnect(now, { within: 31 })], "too long for an answer"],
    ["a message before the invitation", [newMessage(now)], "Only after they accept"],
    ["a step it doesn't know", [{ ...visit, type: "call" }], "Invalid"],
    ["a field it doesn't know", [{ ...visit, note: true }], "Unrecognized key"],
    ["an id that is no UUID", [{ ...visit, id: "s1" }], "Invalid UUID"],
    ["a step without its other path", [{ ...newConnect(now), side: undefined }], "Invalid input"],
  ])("refuses %s", (_name, steps, message) => {
    expect(SequenceStepsSchema.safeParse(steps).error?.message).toContain(message);
  });
});
