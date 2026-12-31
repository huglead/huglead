import {
  type LeadArrival,
  LeadStepAnswer,
  type LeadStepOver,
  LeadStepSkip,
  LeadStepState,
  repositories,
  type RunningSequence,
  SequenceOutcome,
  type SequencePosition,
} from "@huglead/db";
import type { SequenceStep } from "@huglead/shared/dtos";
import {
  openInvitationOf,
  type SequenceEntry,
  type SequencePath,
  type SequenceStop,
  stopBehind,
  waitMs,
} from "@huglead/shared/sequence";
import { sequenceConstants } from "./constants.js";

interface ArrivingLead extends Pick<LeadArrival, "from" | "leadId"> {
  entry: SequenceEntry | null;
}

interface NextStop {
  acceptedStepId: string | null;
  stop: SequenceStop | null;
}

const YES_ANSWERS: ReadonlySet<LeadStepAnswer | null> = new Set([
  LeadStepAnswer.accepted,
  LeadStepAnswer.replied,
]);

function pathOf({ answer, state }: LeadStepOver): SequencePath {
  return state === LeadStepState.known || YES_ANSWERS.has(answer) ? "yes" : "no";
}

export function nextStopOf(steps: readonly SequenceStep[], over: LeadStepOver): NextStop {
  const accepted =
    over.skippedFor === LeadStepSkip.connected ? openInvitationOf(steps, over.stepId) : null;

  return accepted === null
    ? { acceptedStepId: null, stop: stopBehind(steps, over.stepId, pathOf(over)) }
    : { acceptedStepId: accepted.id, stop: stopBehind(steps, accepted.id, "yes") };
}

export function positionAt({ entry, isDeclined, line }: SequenceStop): SequencePosition {
  return entry === null
    ? {
        endLine: line,
        outcome: isDeclined ? SequenceOutcome.declined : SequenceOutcome.done,
        stepId: null,
      }
    : { endLine: null, outcome: null, stepId: entry.step.id };
}

export function arrivalsOf(leads: readonly ArrivingLead[], arrivedAt: Date): LeadArrival[] {
  return leads.flatMap(({ entry, from, leadId }) => {
    if (entry === null) {
      return [];
    }

    const { id: stepId, type, wait } = entry.step;
    const waitedMs = entry.hasWait ? waitMs(wait, Math.random()) : 0;

    return [
      {
        arrivedAt,
        from,
        leadId,
        stepId,
        type,
        wait: entry.hasWait ? wait : null,
        waitsUntil: new Date(arrivedAt.getTime() + waitedMs),
      },
    ];
  });
}

export async function advance(sequence: RunningSequence): Promise<void> {
  const { campaignId, steps } = sequence;
  const { leadStep, sequenceLead } = repositories;
  const now = new Date();
  const over = await leadStep.listOver({ campaignId, limit: sequenceConstants.leadsPerRun });
  const moves = over.flatMap((step) => {
    const { acceptedStepId, stop } = nextStopOf(steps, step);
    const { id, leadId, stepId: from } = step;
    return stop === null ? [] : [{ ...stop, acceptedStepId, from, id, leadId }];
  });

  if (moves.length === 0) {
    return;
  }

  for (const { acceptedStepId, leadId } of moves) {
    if (acceptedStepId !== null) {
      await leadStep.acceptInvitation({ leadId, stepId: acceptedStepId }, now);
    }
  }

  await leadStep.create(sequence, arrivalsOf(moves, now));
  await leadStep.leave(
    sequence,
    moves.map(({ id }) => id),
    now,
  );
  await sequenceLead.move(
    sequence,
    moves.map(({ from, leadId, ...stop }) => ({ ...positionAt(stop), from, leadId })),
  );
}
