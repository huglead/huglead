import { repositories, type RunningSequence } from "@huglead/db";
import { entryOf, firstStop } from "@huglead/shared/sequence";
import { arrivalsOf, positionAt } from "./advance.js";
import { sequenceConstants } from "./constants.js";

export async function letIn(sequence: RunningSequence): Promise<void> {
  const { campaignId, steps } = sequence;
  const { leadStep, sequenceLead } = repositories;
  const now = new Date();
  await sequenceLead.enter(sequence, positionAt(firstStop(steps)), now);
  const arrived = await sequenceLead.listWithoutStep({
    campaignId,
    limit: sequenceConstants.leadsPerRun,
  });

  if (arrived.length > 0) {
    await leadStep.create(
      sequence,
      arrivalsOf(
        arrived.map(({ leadId, stepId }) => ({
          entry: entryOf(steps, stepId),
          from: stepId,
          leadId,
        })),
        now,
      ),
    );
  }
}
