import { repositories } from "@huglead/db";

interface FoundLead {
  campaignId: string;
  leadId: string;
  signalId: string | null;
}

async function countOrUndo(count: Promise<void>, undo: () => Promise<void>): Promise<void> {
  try {
    await count;
  } catch (err) {
    await undo();
    throw err;
  }
}

/**
 * Counts a lead once for the customer, and once for the pace of the search that found it: a search
 * is read more often while its own feed brings leads, not for those of a competitor's employees.
 */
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

  if (queryId !== null) {
    await countOrUndo(
      productQuery.recordGrades({ campaignId, graded: 0, leads: 1, now, queryId }),
      async () => signalGrade.unmarkCounted(found),
    );
  }

  const pacedQueryId = await signalGrade.markPaced(found, now);

  if (pacedQueryId !== null) {
    await countOrUndo(signalQuery.recordLead(pacedQueryId, now), async () =>
      signalGrade.unmarkPaced(found),
    );
  }
}
