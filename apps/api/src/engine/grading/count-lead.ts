import { repositories } from "@huglead/db";

interface FoundLead {
  campaignId: string;
  leadId: string;
  signalId: string | null;
}

export async function countLead(
  { campaignId, leadId, signalId }: FoundLead,
  now: Date,
): Promise<void> {
  if (signalId === null) {
    return;
  }

  const { productQuery, signalGrade, signalQuery } = repositories;
  const found = { campaignId, leadId, signalId };
  const queryId = await signalGrade.markCounted(found, now);

  if (queryId === null) {
    return;
  }

  try {
    await signalQuery.recordLead(queryId, now);
    await productQuery.recordGrades({ campaignId, graded: 0, leads: 1, now, queryId });
  } catch (err) {
    await signalGrade.unmarkCounted(found);
    throw err;
  }
}
