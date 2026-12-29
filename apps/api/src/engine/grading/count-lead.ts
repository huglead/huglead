import { repositories } from "@huglead/db";
import { isUnderEmployeePost } from "../sources/engagement.js";

interface FoundLead {
  campaignId: string;
  leadId: string;
  signalId: string | null;
}

/** A search is read more often while its own feed brings leads, not for those of its employees. */
async function countForPace(queryId: string, signalId: string, now: Date): Promise<void> {
  const signals = await repositories.signal.findByIds([signalId]);

  if (!signals.some(isUnderEmployeePost)) {
    await repositories.signalQuery.recordLead(queryId, now);
  }
}

export async function countLead(
  { campaignId, leadId, signalId }: FoundLead,
  now: Date,
): Promise<void> {
  if (signalId === null) {
    return;
  }

  const { productQuery, signalGrade } = repositories;
  const found = { campaignId, leadId, signalId };
  const queryId = await signalGrade.markCounted(found, now);

  if (queryId === null) {
    return;
  }

  try {
    await countForPace(queryId, signalId, now);
    await productQuery.recordGrades({ campaignId, graded: 0, leads: 1, now, queryId });
  } catch (err) {
    await signalGrade.unmarkCounted(found);
    throw err;
  }
}
