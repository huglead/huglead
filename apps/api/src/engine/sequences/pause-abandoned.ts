import { repositories, SendingAccountKind, type TypesOfAccounts } from "@huglead/db";
import { typesOnChannel } from "@huglead/shared/sequence";
import { reportFailure } from "../report-failure.js";

export const TYPES_OF_ACCOUNTS: TypesOfAccounts = {
  email: typesOnChannel(SendingAccountKind.email),
  linkedin: typesOnChannel(SendingAccountKind.linkedin),
};

/**
 * Pauses every sequence whose sender has left, or has no account for one of its steps any more.
 * Whoever took the account away is done by then, and the next run repeats it when this fails.
 */
export async function pauseAbandoned(): Promise<void> {
  await reportFailure("sequence_pause_abandoned", async () =>
    repositories.campaignSequence.pauseAbandoned(TYPES_OF_ACCOUNTS),
  );
}
