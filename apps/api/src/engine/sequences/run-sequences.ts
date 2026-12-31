import {
  type AccountAtUnipile,
  type AccountOwner,
  LeadStepSkip,
  repositories,
  type RunningSequence,
  SendingAccountKind,
  SendingAccountStatus,
} from "@huglead/db";
import { channelsOf, isBehindReply, typesOnChannel, walkSequence } from "@huglead/shared/sequence";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { reportFailure } from "../report-failure.js";
import { profileAddressOf } from "../sending/connections.js";
import { ownerOf } from "../sending/daily-limit.js";
import { advance } from "./advance.js";
import { checkUnanswered } from "./answers.js";
import { sequenceConstants } from "./constants.js";
import { letIn } from "./enter.js";
import { handOutDue } from "./hand-out.js";
import { settleStuck } from "./settle.js";

async function runningAccountsOf({
  organizationId,
  senderId: userId,
  steps,
}: RunningSequence): Promise<AccountAtUnipile[]> {
  const channels = channelsOf(steps);
  const accounts = await repositories.sendingAccount.listConnected({ organizationId, userId });

  return accounts.filter(
    ({ kind, status }) => status === SendingAccountStatus.running && channels.includes(kind),
  );
}

async function stopLeaving({ campaignId, steps }: RunningSequence): Promise<void> {
  const ids = walkSequence(steps).map(({ step }) => step.id);

  await repositories.sequenceLead.stop({
    behindReply: ids.filter((id) => isBehindReply(steps, id)),
    campaignId,
  });
}

async function skipWithoutProfile({
  campaignId,
  organizationId,
}: RunningSequence): Promise<boolean> {
  const now = new Date();
  const due = await repositories.leadStep.listDue(
    {
      before: new Date(now.getTime() + sequenceConstants.runEveryMs),
      campaignId,
      limit: sequenceConstants.leadsPerRun,
    },
    typesOnChannel(SendingAccountKind.linkedin),
  );
  const leads = await repositories.lead.listByIds(
    due.map(({ leadId }) => leadId),
    organizationId,
  );
  const unreachable = new Set(
    leads.filter((lead) => profileAddressOf(lead) === null).map(({ id }) => id),
  );
  const ids = due.filter(({ leadId }) => unreachable.has(leadId)).map(({ id }) => id);
  await repositories.leadStep.skip(ids, LeadStepSkip.no_profile, now);

  return ids.length > 0;
}

async function runSequence(sequence: RunningSequence): Promise<AccountOwner[]> {
  const { campaignId } = sequence;
  const accounts = await runningAccountsOf(sequence);
  const linkedin = accounts.find(({ kind }) => kind === SendingAccountKind.linkedin);
  await stopLeaving(sequence);
  await letIn(sequence);
  await settleStuck(sequence);
  await repositories.leadStep.saveAccepted({ campaignId });

  if (linkedin !== undefined) {
    await checkUnanswered(sequence, linkedin);
  }

  await advance(sequence);

  while (linkedin !== undefined && (await skipWithoutProfile(sequence))) {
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
  const sequence = await repositories.campaignSequence.findRunning(campaignId);
  await handOutFor(await run(sequence === null ? [] : [sequence]));
}
