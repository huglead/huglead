import { type PersonInSequences, repositories } from "@huglead/db";

/**
 * Ends every sequence that wrote to a removed person or would, and deletes what those sequences
 * know about them. Their steps are forgotten last, as they say where a run that broke off goes on.
 */
export async function forgetInSequences(person: PersonInSequences): Promise<void> {
  const { sequenceRemoval } = repositories;
  const leadIds = await sequenceRemoval.listLeads(person);

  if (leadIds.length === 0) {
    return;
  }

  await sequenceRemoval.stop(leadIds, new Date());
  await sequenceRemoval.forgetSentTexts(person, leadIds);
  await sequenceRemoval.deleteComments(person, leadIds);
  await sequenceRemoval.forgetSteps(person, leadIds);
}
