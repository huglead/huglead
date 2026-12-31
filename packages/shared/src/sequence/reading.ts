import type {
  SendingAccountKind,
  SequenceStep,
  SequenceStepType,
  SplitSequenceStep,
} from "@huglead/storage-values";
import {
  isSplitStep,
  sequenceStepDefinitions,
  sidePathOf,
  splitOf,
  type SequencePath,
} from "./steps.js";
import { amountText } from "./waits.js";

export const ROOT_LINE = "root";

export interface SequencePlace {
  index: number;
  line: string;
}

export interface SequenceContext {
  isConnected: boolean;
  isFollowed: boolean;
  isInvitationOpen: boolean;
  isInvited: boolean;
  threadId: string | null;
}

export interface SequenceEntry extends SequencePlace {
  context: SequenceContext;
  hasWait: boolean;
  path: SequencePath | null;
  step: SequenceStep;
}

export interface SequenceViolation {
  id: string;
  reason: string;
  type: SequenceStepType;
}

type Steps = readonly SequenceStep[];

const NEW_LEAD: SequenceContext = {
  isConnected: false,
  isFollowed: false,
  isInvitationOpen: false,
  isInvited: false,
  threadId: null,
};

const CHANNEL_ORDER: readonly SendingAccountKind[] = ["linkedin", "email"];

function contextBehind(
  context: SequenceContext,
  step: SequenceStep,
  path: SequencePath | null,
): SequenceContext {
  switch (step.type) {
    case "connect":
      return path === "yes"
        ? { ...context, isConnected: true, isFollowed: true, isInvited: true }
        : { ...context, isInvitationOpen: true, isInvited: true };
    case "withdraw":
      return { ...context, isInvitationOpen: false };
    case "follow":
      return { ...context, isFollowed: true };
    case "email":
      return { ...context, threadId: step.id };
    default:
      return context;
  }
}

function mainPathOf(step: SequenceStep): SequencePath | null {
  return isSplitStep(step) ? splitOf(step).main : null;
}

function walkLine(
  steps: Steps,
  line: string,
  start: Pick<SequenceEntry, "context" | "path">,
): SequenceEntry[] {
  let { context, path } = start;

  return steps.flatMap((step, index) => {
    const entry = { context, hasWait: path !== "no", index, line, path, step };
    const side = isSplitStep(step) ? sideStartOf(step, context) : null;
    path = mainPathOf(step);
    context = contextBehind(context, step, path);

    return side === null ? [entry] : [entry, ...walkLine(side.steps, step.id, side)];
  });
}

function sideStartOf(step: SplitSequenceStep, context: SequenceContext) {
  const path = sidePathOf(step);
  return { context: contextBehind(context, step, path), path, steps: step.side };
}

export function walkSequence(steps: Steps): SequenceEntry[] {
  return walkLine(steps, ROOT_LINE, { context: NEW_LEAD, path: null });
}

export function entryOf(steps: Steps, id: string): SequenceEntry | null {
  return walkSequence(steps).find(({ step }) => step.id === id) ?? null;
}

export function linesOf(steps: Steps): string[] {
  const splits = walkSequence(steps).filter(({ step }) => isSplitStep(step));
  return [ROOT_LINE, ...splits.map(({ step }) => step.id)];
}

function lineStart(steps: Steps, line: string) {
  if (line === ROOT_LINE) {
    return { context: NEW_LEAD, steps };
  }

  const entry = entryOf(steps, line);
  return entry !== null && isSplitStep(entry.step) ? sideStartOf(entry.step, entry.context) : null;
}

export function stepsOfLine(steps: Steps, line: string): Steps | null {
  return lineStart(steps, line)?.steps ?? null;
}

export function contextAt(steps: Steps, { index, line }: SequencePlace): SequenceContext | null {
  const start = lineStart(steps, line);

  return start === null
    ? null
    : start.steps
        .slice(0, index)
        .reduce((context, step) => contextBehind(context, step, mainPathOf(step)), start.context);
}

export function contextBelow({
  context,
  step,
}: Pick<SequenceEntry, "context" | "step">): SequenceContext {
  return contextBehind(context, step, mainPathOf(step));
}

export function reasonAgainst(type: SequenceStepType, context: SequenceContext): string | null {
  switch (type) {
    case "connect":
      if (context.isConnected) {
        return "They are connected here";
      }

      return context.isInvited ? "They are invited already" : null;
    case "message":
      return context.isConnected ? null : "Only after they accept";
    case "follow":
      if (context.isConnected) {
        return "Connecting follows them already";
      }

      return context.isFollowed ? "They are followed already" : null;
    case "withdraw":
      return context.isInvitationOpen ? null : "Only where an invitation is open";
    case "followup":
      return context.threadId === null ? "Only after an email" : null;
    default:
      return null;
  }
}

export function violationsOf(steps: Steps): SequenceViolation[] {
  return walkSequence(steps).flatMap(({ context, step: { id, type } }) => {
    const reason = reasonAgainst(type, context);
    return reason === null ? [] : [{ id, reason, type }];
  });
}

export function channelsOfTypes(types: readonly SequenceStepType[]): SendingAccountKind[] {
  const used = new Set<SendingAccountKind>(
    types.map((type) => sequenceStepDefinitions[type].channel),
  );

  return CHANNEL_ORDER.filter((channel) => used.has(channel));
}

export function channelsOf(steps: Steps): SendingAccountKind[] {
  return channelsOfTypes(walkSequence(steps).map(({ step }) => step.type));
}

export function pathText(step: SplitSequenceStep, path: SequencePath): string {
  const split = splitOf(step);
  return path === "yes" ? split.yes : `${split.no} after ${amountText(step.within, "days")}`;
}
