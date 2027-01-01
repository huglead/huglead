import {
  type AccountAtUnipile,
  type AccountOwner,
  repositories,
  type RunningSequence,
  SendingAccountKind,
  SendingAccountStatus,
  type TypesOfAccounts,
} from "@huglead/db";
import {
  channelsOf,
  isBehindReply,
  ROOT_LINE,
  typesOnChannel,
  walkSequence,
} from "@huglead/shared/sequence";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { reportFailure } from "../report-failure.js";
import { ownerOf } from "../sending/daily-limit.js";
import { advance } from "./advance.js";
import { checkUnanswered } from "./answers.js";
import { sequenceConstants } from "./constants.js";
import { letIn } from "./enter.js";
import { handOutDue } from "./hand-out.js";
import { meetLater } from "./meet-lead.js";
import { moveReplied } from "./move-replied.js";
import { settleStuck } from "./settle.js";
import { addressOf, NOT_REACHED } from "./step-task.js";

async function runningAccountsOf({
  organizationId,
  senderId: userId,
}: RunningSequence): Promise<AccountAtUnipile[]> {
  const accounts = await repositories.sendingAccount.listConnected({ organizationId, userId });
  return accounts.filter(({ status }) => status === SendingAccountStatus.running);
}

async function stopLeaving({ campaignId, steps }: RunningSequence): Promise<void> {
  const ids = walkSequence(steps).map(({ step }) => step.id);

  await repositories.sequenceLead.stop({
    behindReply: ids.filter((id) => isBehindReply(steps, id)),
    campaignId,
    endLine: ROOT_LINE,
    endedAt: new Date(),
  });
}

async function skipUnreachable(
  { campaignId, organizationId }: RunningSequence,
  kind: SendingAccountKind,
): Promise<boolean> {
  const now = new Date();
  const due = await repositories.leadStep.listDue(
    {
      before: new Date(now.getTime() + sequenceConstants.runEveryMs),
      campaignId,
      limit: sequenceConstants.leadsPerRun,
    },
    typesOnChannel(kind),
  );
  const leads = await repositories.lead.listByIds(
    due.map(({ leadId }) => leadId),
    organizationId,
  );
  const unreachable = new Set(
    leads.filter((lead) => addressOf(lead, kind) === null).map(({ id }) => id),
  );
  const ids = due.filter(({ leadId }) => unreachable.has(leadId)).map(({ id }) => id);
  await repositories.leadStep.skip(ids, NOT_REACHED[kind], now);

  return ids.length > 0;
}

async function skipUnreachableOn(
  sequence: RunningSequence,
  kinds: readonly SendingAccountKind[],
): Promise<boolean> {
  let hasSkipped = false;

  for (const kind of kinds) {
    hasSkipped = (await skipUnreachable(sequence, kind)) || hasSkipped;
  }

  return hasSkipped;
}

const TYPES_OF_ACCOUNTS: TypesOfAccounts = {
  email: typesOnChannel(SendingAccountKind.email),
  linkedin: typesOnChannel(SendingAccountKind.linkedin),
};

/** Without its account nobody hears of a reply, so nobody's time runs out meanwhile. */
async function holdSignedOut(): Promise<void> {
  const { leadStep } = repositories;
  const now = new Date();
  await leadStep.hold(TYPES_OF_ACCOUNTS, now);
  await leadStep.release(TYPES_OF_ACCOUNTS, {
    now,
    quietUntil: new Date(now.getTime() + sequenceConstants.quietAfterSignInMs),
  });
}

async function closeExpired(
  sequence: RunningSequence,
  accounts: readonly AccountAtUnipile[],
): Promise<void> {
  const linkedin = accounts.find(({ kind }) => kind === SendingAccountKind.linkedin);

  if (linkedin !== undefined) {
    await meetLater(sequence, linkedin);
    await checkUnanswered(sequence, linkedin);
  }

  await repositories.leadStep.expireTexts(
    { before: new Date(), campaignId: sequence.campaignId },
    accounts.flatMap(({ kind }) => typesOnChannel(kind)),
  );
}

async function runSequence(sequence: RunningSequence): Promise<AccountOwner[]> {
  const { campaignId, steps } = sequence;
  const running = await runningAccountsOf(sequence);
  const channels = channelsOf(steps);
  const accounts = running.filter(({ kind }) => channels.includes(kind));
  await moveReplied(sequence);
  await stopLeaving(sequence);
  await letIn(sequence);
  await settleStuck(sequence);
  await repositories.leadStep.saveAccepted({ campaignId });
  await closeExpired(sequence, running);
  await advance(sequence);

  while (
    await skipUnreachableOn(
      sequence,
      accounts.map(({ kind }) => kind),
    )
  ) {
    await advance(sequence);
  }

  return accounts.map((account) => ({ kind: account.kind, owner: ownerOf(account) }));
}

async function run(sequences: readonly RunningSequence[]): Promise<AccountOwner[]> {
  const accounts: AccountOwner[] = [];

  for (const sequence of sequences) {
    const { campaignId, senderId } = sequence;
    await reportFailure(
      "sequence_run",
      async () => {
        if (await isSequenceOn(senderId)) {
          accounts.push(...(await runSequence(sequence)));
        }
      },
      { campaignId },
    );
  }

  return accounts;
}

async function handOutFor(accounts: readonly AccountOwner[]): Promise<void> {
  const byOwner = new Map(accounts.map((account) => [Object.values(account).join(), account]));

  for (const account of byOwner.values()) {
    await reportFailure("sequence_hand_out", async () => handOutDue(account));
  }
}

export async function runSequences(): Promise<void> {
  await holdSignedOut();
  const accounts: AccountOwner[] = [];
  let after = "";
  let listed: number;

  do {
    const sequences = await repositories.campaignSequence.listRunning({
      after,
      limit: sequenceConstants.sequencesPerPage,
    });
    accounts.push(...(await run(sequences)));
    after = sequences.at(-1)?.campaignId ?? after;
    listed = sequences.length;
  } while (listed === sequenceConstants.sequencesPerPage);

  await handOutFor(accounts);
}

export async function runSequenceNow(campaignId: string): Promise<void> {
  await holdSignedOut();
  const sequence = await repositories.campaignSequence.findRunning(campaignId);
  await handOutFor(await run(sequence === null ? [] : [sequence]));
}
