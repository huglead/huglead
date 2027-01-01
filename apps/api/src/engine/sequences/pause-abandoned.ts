import { repositories, SendingAccountKind, type TypesOfAccounts } from "@huglead/db";
import { typesOnChannel } from "@huglead/shared/sequence";
import { reportFailure } from "../report-failure.js";

export const TYPES_OF_ACCOUNTS: TypesOfAccounts = {
  email: typesOnChannel(SendingAccountKind.email),
  linkedin: typesOnChannel(SendingAccountKind.linkedin),
};

export async function pauseAbandoned(): Promise<void> {
  await reportFailure("sequence_pause_abandoned", async () =>
    repositories.campaignSequence.pauseAbandoned(TYPES_OF_ACCOUNTS),
  );
}
