import { repositories, type RunningSequence } from "@huglead/db";
import { ROOT_LINE, type SequenceStop, stopBehind } from "@huglead/shared/sequence";
import { arrivalsOf, positionAt } from "./advance.js";
import { sequenceConstants } from "./constants.js";

/** For who replied to a text that the sequence doesn't have any more. */
const THE_END: SequenceStop = { entry: null, isDeclined: false, line: ROOT_LINE };

/** Takes leads from wherever they are to the Replied path of the last text they answered. */
export async function moveReplied(sequence: RunningSequence): Promise<void> {
  const { campaignId, steps } = sequence;
  const { leadStep, sequenceLead } = repositories;
  const now = new Date();
  const replied = await leadStep.listReplied({ campaignId, limit: sequenceConstants.leadsPerRun });
  const last = new Map(replied.map(({ leadId, stepId }) => [leadId, stepId]));

  if (last.size === 0) {
    return;
  }

  const moves = [...last].map(([leadId, stepId]) => ({
    ...(stopBehind(steps, stepId, "yes") ?? THE_END),
    from: null,
    leadId,
  }));

  const places = moves.map(({ from, leadId, ...stop }) => ({ ...positionAt(stop), from, leadId }));
  await leadStep.create(sequence, arrivalsOf(moves, now));
  await sequenceLead.move(sequence, places, now);
  await leadStep.closeReplied(
    replied.map(({ id }) => id),
    places,
    now,
  );
}
