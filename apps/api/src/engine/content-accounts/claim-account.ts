import {
  type ContentAccount,
  type ContentAccountPlace,
  ContentAccountStatus,
  type ContentClaim,
  type HeldContentAccount,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { runInBackground } from "../../lib/background.js";
import { reportMessage } from "../../lib/error-reporting.js";
import {
  type AdaptlyPostAccount,
  isOnNetwork,
  listAccounts,
  revokeLoginLink,
} from "../vendors/adaptlypost.js";
import { tryToDeleteClaimedAccount } from "./removed-accounts.js";

const ATTEMPT_LIFETIME_MS = time.ONE_HOUR;
const MAX_ROUNDS = 4;

export type ClaimOutcome = "again" | "connected" | "refused";

export type OwnContentAttempt = ContentAccount & { organizationId: string; userId: string };

interface Returned {
  account: AdaptlyPostAccount;
  attempt: OwnContentAttempt;
  claim: ContentClaim;
}

async function repeatedOutcome(
  { network, organizationId, removedAt }: Pick<ContentAccount, "removedAt"> & ContentAccountPlace,
  adaptlyAccountId: string,
): Promise<ClaimOutcome> {
  if (removedAt !== null) {
    return "again";
  }

  const connected = await repositories.contentAccount.findConnected({ network, organizationId });
  return connected?.adaptlyAccountId === adaptlyAccountId ? "connected" : "refused";
}

async function connectNew({ account, attempt, claim }: Returned): Promise<ClaimOutcome | null> {
  const { contentAccount } = repositories;
  const connected = await contentAccount.findConnected(attempt);

  if (connected !== null) {
    await contentAccount.makeRoom(connected.id, claim);
  }

  const { id: adaptlyAccountId, isCompanyPage, name } = account;
  const returned = { adaptlyAccountId, isCompanyPage, name };
  return (await contentAccount.connect(returned, claim)) ? "connected" : null;
}

async function removeLeftBehind({
  account,
  attempt,
  claim,
}: Returned): Promise<ClaimOutcome | null> {
  if (!(await repositories.contentAccount.reserveLeftBehind(account.id, claim))) {
    return null;
  }

  await tryToDeleteClaimedAccount({ adaptlyAccountId: account.id, id: attempt.id });
  return "again";
}

async function takeFromBoth(
  holder: ContentAccount,
  { account, attempt, claim }: Returned,
): Promise<ClaimOutcome | null> {
  const contested: Pick<HeldContentAccount, "adaptlyAccountId" | "id"> = {
    adaptlyAccountId: account.id,
    id: holder.id,
  };

  if (!(await repositories.contentAccount.takeAway(contested, claim))) {
    return null;
  }

  reportMessage("Two organizations connected the same account to post from", "error", {
    extra: {
      accountId: holder.id,
      attemptId: attempt.id,
      organizationIds: [holder.organizationId, attempt.organizationId],
    },
  });
  await tryToDeleteClaimedAccount(contested);
  return "refused";
}

async function claimReturned(returned: Returned): Promise<ClaimOutcome | null> {
  const { account, attempt, claim } = returned;
  const holder = await repositories.contentAccount.findByAdaptlyAccountId(account.id);
  const isNew = !attempt.knownAccountIds.includes(account.id);

  if (holder === null) {
    return isNew ? connectNew(returned) : removeLeftBehind(returned);
  }

  if (holder.organizationId !== attempt.organizationId) {
    return isNew ? takeFromBoth(holder, returned) : "refused";
  }

  if (holder.connectedAt === null) {
    return "again";
  }

  const { isCompanyPage, name } = account;
  const facts = { isCompanyPage, name, userId: attempt.userId };
  return (await repositories.contentAccount.signInAgain(holder.id, facts, claim))
    ? "connected"
    : null;
}

function missingOutcome(round: number): ClaimOutcome {
  return round === 1 ? "refused" : "again";
}

function undecidedOutcome(round: number): ClaimOutcome | null {
  return round < MAX_ROUNDS ? null : "refused";
}

async function readReturned(
  { network }: OwnContentAttempt,
  adaptlyAccountId: string,
): Promise<AdaptlyPostAccount | null> {
  const account = (await listAccounts()).find(({ id }) => id === adaptlyAccountId);

  return account?.status === ContentAccountStatus.active && isOnNetwork(account, network)
    ? account
    : null;
}

async function claimOpenAttempt(
  attempt: OwnContentAttempt,
  adaptlyAccountId: string,
): Promise<ClaimOutcome> {
  const { contentAccount } = repositories;
  const attemptedSince = new Date(Date.now() - ATTEMPT_LIFETIME_MS);

  for (let round = 1; attempt.attemptedAt > attemptedSince; round += 1) {
    const listedSince = new Date();
    const account = await readReturned(attempt, adaptlyAccountId);
    const claim = { at: new Date(), attemptedSince, attemptId: attempt.id, listedSince };
    const outcome =
      account === null
        ? missingOutcome(round)
        : ((await claimReturned({ account, attempt, claim })) ?? undecidedOutcome(round));

    if (outcome === "connected") {
      return outcome;
    }

    if (outcome !== null) {
      await contentAccount.refuse(claim, { mayTryAgain: outcome === "again" });
    }

    const current = await contentAccount.findByState(attempt.state);

    if (current?.confirmedAt) {
      return repeatedOutcome({ ...attempt, removedAt: current.removedAt }, adaptlyAccountId);
    }

    if (outcome !== null) {
      return outcome;
    }
  }

  return "refused";
}

export async function claimAccount(
  attempt: OwnContentAttempt,
  adaptlyAccountId: string,
): Promise<ClaimOutcome> {
  if (!(await repositories.contentAccount.takeAnswer(attempt.id, adaptlyAccountId))) {
    return "refused";
  }

  if (attempt.confirmedAt !== null) {
    return repeatedOutcome(attempt, adaptlyAccountId);
  }

  const outcome = await claimOpenAttempt(attempt, adaptlyAccountId);
  runInBackground(revokeLoginLink(attempt.linkToken), { phase: "content_login_link_revoke" });
  return outcome;
}
