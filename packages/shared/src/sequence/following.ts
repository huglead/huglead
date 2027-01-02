import type { ConnectSequenceStep, SequenceStep } from "@huglead/storage-values";
import {
  contextAt,
  entryOf,
  ROOT_LINE,
  type SequenceEntry,
  type SequencePlace,
  walkSequence,
} from "./reading.js";
import { isSplitStep, type SequencePath, sidePathOf } from "./steps.js";

export interface SequenceStop {
  entry: SequenceEntry | null;
  isDeclined: boolean;
  line: string;
}

type Steps = readonly SequenceStep[];

function stopAt(steps: Steps, place: SequencePlace): SequenceStop {
  const { index, line } = place;
  const entry = walkSequence(steps).find((one) => one.line === line && one.index === index);
  const context = contextAt(steps, place);

  return {
    entry: entry ?? null,
    isDeclined: context?.isInvited === true && !context.isConnected,
    line,
  };
}

export function firstStop(steps: Steps): SequenceStop {
  return stopAt(steps, { index: 0, line: ROOT_LINE });
}

export function stopBehind(steps: Steps, id: string, path: SequencePath): SequenceStop | null {
  const passed = entryOf(steps, id);

  if (passed === null) {
    return null;
  }

  const { index, line, step } = passed;
  const isAside = isSplitStep(step) && path === sidePathOf(step);

  return stopAt(steps, isAside ? { index: 0, line: id } : { index: index + 1, line });
}

function splitsAbove(steps: Steps, id: string): SequenceEntry[] {
  const above = entryOf(steps, entryOf(steps, id)?.line ?? ROOT_LINE);
  return above === null ? [] : [above, ...splitsAbove(steps, above.step.id)];
}

export function isBehindReply(steps: Steps, id: string): boolean {
  return splitsAbove(steps, id).some(({ step }) => isSplitStep(step) && sidePathOf(step) === "yes");
}

export function openInvitationOf(steps: Steps, id: string): ConnectSequenceStep | null {
  return (
    splitsAbove(steps, id)
      .map(({ step }) => step)
      .find((step) => step.type === "connect") ?? null
  );
}
