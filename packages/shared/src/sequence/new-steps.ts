import type {
  ConnectSequenceStep,
  EmailSequenceStep,
  FollowUpSequenceStep,
  MessageSequenceStep,
  PlainSequenceStep,
  SequenceStep,
  SequenceStepType,
  SequenceWait,
} from "@huglead/storage-values";
import { startingTexts } from "./texts.js";

const DAYS_FOR_AN_ANSWER = 7;
const DAYS_FOR_A_REPLY = 3;

type PlainType = PlainSequenceStep["type"];

function commonFields(wait: SequenceWait) {
  return { id: crypto.randomUUID(), wait };
}

function textFields(text: string) {
  return { mode: "ai" as const, text };
}

function emailFields() {
  return { ...textFields(startingTexts.email), format: "text" as const, html: null };
}

function splitFields(within: number) {
  return { side: [], within };
}

export function newPlainStep(type: PlainType, wait: SequenceWait): PlainSequenceStep {
  return type === "comment"
    ? { ...commonFields(wait), ...textFields(startingTexts.comment), type }
    : { ...commonFields(wait), type };
}

export function newConnect(
  wait: SequenceWait,
  settings: Partial<Pick<ConnectSequenceStep, "note" | "side" | "within">> = {},
): ConnectSequenceStep {
  return {
    ...commonFields(wait),
    ...textFields(startingTexts.note),
    ...splitFields(DAYS_FOR_AN_ANSWER),
    note: false,
    ...settings,
    type: "connect",
  };
}

export function newMessage(wait: SequenceWait, within = DAYS_FOR_A_REPLY): MessageSequenceStep {
  return {
    ...commonFields(wait),
    ...textFields(startingTexts.message),
    ...splitFields(within),
    type: "message",
  };
}

export function newEmail(wait: SequenceWait, within = DAYS_FOR_A_REPLY): EmailSequenceStep {
  return {
    ...commonFields(wait),
    ...emailFields(),
    ...splitFields(within),
    subject: startingTexts.subject,
    type: "email",
  };
}

export function newFollowUp(wait: SequenceWait, within = DAYS_FOR_A_REPLY): FollowUpSequenceStep {
  return { ...commonFields(wait), ...emailFields(), ...splitFields(within), type: "followup" };
}

export function newStep(type: SequenceStepType, wait: SequenceWait): SequenceStep {
  switch (type) {
    case "connect":
      return newConnect(wait);
    case "message":
      return newMessage(wait);
    case "email":
      return newEmail(wait);
    case "followup":
      return newFollowUp(wait);
    default:
      return newPlainStep(type, wait);
  }
}
