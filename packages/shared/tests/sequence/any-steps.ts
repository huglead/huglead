import type { SequenceStep } from "@huglead/storage-values";
import fc from "fast-check";
import {
  newConnect,
  newEmail,
  newFollowUp,
  newMessage,
  newPlainStep,
} from "../../src/sequence/new-steps.js";
import { waitFixed } from "../../src/sequence/waits.js";

const DEEPEST = 3;

function withSide<Step extends SequenceStep>(step: Step, side: SequenceStep[]): Step {
  return { ...step, side };
}

function anyLine(depth: number): fc.Arbitrary<SequenceStep[]> {
  const side = depth === DEEPEST ? fc.constant([]) : anyLine(depth + 1);
  const step = fc.oneof(
    fc
      .constantFrom("visit", "like", "follow", "withdraw", "comment")
      .map((type) => newPlainStep(type, waitFixed(1))),
    fc
      .tuple(fc.constantFrom(newConnect, newMessage, newEmail, newFollowUp), side)
      .map(([create, steps]) => withSide(create(waitFixed(1)), steps)),
  );

  return fc.array(step, { maxLength: 4 });
}

export const anySteps = anyLine(0);
