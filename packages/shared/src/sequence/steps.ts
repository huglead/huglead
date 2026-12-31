import type {
  SendingAccountKind,
  SequenceStep,
  SequenceStepType,
  SplitSequenceStep,
} from "@huglead/storage-values";

export type SequencePath = "yes" | "no";

export type SequenceTextKind = "comment" | "email" | "message";

export type SequenceStepKind = "send" | "tidy" | "touch";

interface SequenceSplit {
  main: SequencePath;
  no: string;
  yes: string;
}

interface SequenceStepDefinition {
  channel: SendingAccountKind;
  kind: SequenceStepKind;
  name: string;
  split: SequenceSplit | null;
  text: SequenceTextKind | null;
}

const ANSWER: SequenceSplit = { main: "yes", no: "Not accepted", yes: "Accepted" };
const REPLY: SequenceSplit = { main: "no", no: "Not replied", yes: "Replied" };

export const sequenceStepDefinitions = {
  connect: { channel: "linkedin", kind: "send", name: "Connect", split: ANSWER, text: null },
  message: { channel: "linkedin", kind: "send", name: "Message", split: REPLY, text: "message" },
  visit: { channel: "linkedin", kind: "touch", name: "Visit profile", split: null, text: null },
  like: { channel: "linkedin", kind: "touch", name: "Like a post", split: null, text: null },
  comment: { channel: "linkedin", kind: "send", name: "Comment", split: null, text: "comment" },
  follow: { channel: "linkedin", kind: "touch", name: "Follow", split: null, text: null },
  withdraw: {
    channel: "linkedin",
    kind: "tidy",
    name: "Withdraw invitation",
    split: null,
    text: null,
  },
  email: { channel: "email", kind: "send", name: "Email", split: REPLY, text: "email" },
  followup: { channel: "email", kind: "send", name: "Follow-up", split: REPLY, text: "email" },
} as const satisfies Record<SequenceStepType, SequenceStepDefinition>;

export const sequenceStepTypes: readonly SequenceStepType[] = [
  "connect",
  "message",
  "visit",
  "like",
  "comment",
  "follow",
  "withdraw",
  "email",
  "followup",
];

export function typesOnChannel(channel: SendingAccountKind): SequenceStepType[] {
  return sequenceStepTypes.filter((type) => sequenceStepDefinitions[type].channel === channel);
}

export function hasSettings(type: SequenceStepType): boolean {
  const { split, text } = sequenceStepDefinitions[type];
  return split !== null || text !== null;
}

export function isSplitStep(step: SequenceStep): step is SplitSequenceStep {
  return "side" in step;
}

export function splitOf(step: SplitSequenceStep): SequenceSplit {
  return sequenceStepDefinitions[step.type].split;
}

export function sidePathOf(step: SplitSequenceStep): SequencePath {
  return splitOf(step).main === "yes" ? "no" : "yes";
}
