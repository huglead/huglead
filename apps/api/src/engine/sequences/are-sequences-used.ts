import { repositories } from "@huglead/db";
import { isSequenceOn } from "../../lib/feature-flags.js";

interface SequenceUser {
  organizationId: string;
  userId: string;
}

export async function areSequencesUsed({ organizationId, userId }: SequenceUser): Promise<boolean> {
  return (
    (await repositories.campaignSequence.existsInOrganization(organizationId)) &&
    isSequenceOn(userId)
  );
}
