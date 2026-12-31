import {
  SequenceTemplate,
  SequenceTemplateSchema,
  type SequenceStep,
} from "@huglead/storage-values";
import { newConnect, newEmail, newFollowUp, newMessage, newPlainStep } from "./new-steps.js";
import { fitTexts } from "./texts.js";
import { waitBetween, waitFixed, waitNothing } from "./waits.js";

interface ReadyMadeSequence {
  build: () => SequenceStep[];
  name: string;
}

const READY_MADE: Readonly<Record<SequenceTemplate, ReadyMadeSequence>> = {
  warm: {
    build: () => [
      newPlainStep("visit", waitNothing()),
      newPlainStep("like", waitFixed(1)),
      newConnect(waitBetween(1, 2), { side: [newPlainStep("withdraw", waitNothing())] }),
      newMessage(waitFixed(1)),
      newEmail(waitNothing()),
    ],
    name: "Warm intro",
  },
  direct: {
    build: () => [
      newConnect(waitNothing()),
      newMessage(waitFixed(3, "hours"), 4),
      newMessage(waitNothing()),
    ],
    name: "Straight to connect",
  },
  talk: {
    build: () => [
      newPlainStep("follow", waitNothing()),
      newPlainStep("comment", waitBetween(2, 5, "hours")),
      newConnect(waitBetween(1, 2), {
        note: true,
        side: [newPlainStep("like", waitNothing()), newPlainStep("withdraw", waitFixed(7))],
      }),
      newMessage(waitFixed(1)),
      newMessage(waitNothing()),
    ],
    name: "Join the conversation",
  },
  emails: {
    build: () => [
      newEmail(waitNothing()),
      newFollowUp(waitNothing(), 5),
      newFollowUp(waitNothing(), 5),
    ],
    name: "Three emails",
  },
  email_first: {
    build: () => [
      newEmail(waitNothing()),
      newFollowUp(waitNothing(), 4),
      newPlainStep("visit", waitNothing()),
      newConnect(waitBetween(1, 2), { side: [newPlainStep("withdraw", waitNothing())] }),
      newMessage(waitFixed(1)),
    ],
    name: "Email, then LinkedIn",
  },
  both: {
    build: () => [
      newConnect(waitNothing(), {
        note: true,
        side: [newEmail(waitNothing()), newFollowUp(waitNothing(), 4)],
        within: 5,
      }),
      newMessage(waitFixed(1)),
      newMessage(waitNothing(), 4),
    ],
    name: "Two ways in",
  },
  slow: {
    build: () => [
      newPlainStep("visit", waitNothing()),
      newPlainStep("follow", waitBetween(2, 3)),
      newPlainStep("like", waitBetween(2, 4)),
      newPlainStep("comment", waitBetween(2, 4)),
      newConnect(waitBetween(3, 5), { within: 14 }),
      newMessage(waitFixed(1), 5),
      newEmail(waitNothing(), 5),
      newFollowUp(waitNothing(), 5),
    ],
    name: "Slow and steady",
  },
  blank: { build: () => [], name: "Blank" },
};

export const recommendedTemplate = SequenceTemplate.warm;

export const sequenceTemplates = SequenceTemplateSchema.options.map((id) => ({
  id,
  name: READY_MADE[id].name,
}));

export function templateSteps(template: SequenceTemplate): SequenceStep[] {
  return fitTexts(READY_MADE[template].build());
}
