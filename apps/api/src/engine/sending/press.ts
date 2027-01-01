import {
  type AccountAtUnipile,
  type LeadMessage,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  type LostPress,
  MessageChannel,
  type OutgoingMessage,
  type ProviderIds,
  repositories,
  SendingAccountStatus,
  type SentFacts,
} from "@huglead/db";
import { runInBackground } from "../../lib/background.js";
import {
  type ClaimedPlaces,
  claimPlaces,
  type PlaceLimit,
  releasePlaces,
} from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { enqueue } from "../enqueue.js";
import { reportFailure } from "../report-failure.js";
import { sequenceConstants } from "../sequences/constants.js";
import { isLimitReached } from "../vendors/unipile-linkedin-people.js";
import { isAccountGone } from "../vendors/unipile.js";
import { dailyLimitOf } from "./daily-limit.js";
import { enqueueLooks, isLostOneThere } from "./look-up.js";
import { isToSamePlace, pressesBefore } from "./lost-presses.js";
import { isSameAddress } from "./mail-identity.js";
import { failureOf, NotSentError } from "./refusal.js";
import { senderOf } from "./senders.js";
import { settleSent } from "./settle-sent.js";

interface Press {
  account: AccountAtUnipile;
  message: OutgoingMessage;
  userId: string;
}

export interface FirstPress extends Press {
  leadStepId: string | null;
  previous: LeadMessage | null;
}

export interface AnswerPress extends Press {
  after: string | null;
  occurredAt: Date;
  repliesTo: ProviderIds;
  sentBefore: number;
  unsureSince: Date | null;
}

export interface StepPress extends Press {
  claimedAt: Date;
  leadStepId: string;
  repliesTo: LeadMessage | null;
}

interface Refusal {
  account: AccountAtUnipile;
  err: unknown;
  startedAt: Date;
}

/** An answer needs no place, and a step comes with its own. */
function dailyLimits(message: OutgoingMessage, account: AccountAtUnipile): PlaceLimit[] {
  return message.kind === LeadMessageKind.answer || message.kind === LeadMessageKind.step
    ? []
    : [dailyLimitOf(account, senderOf(message).dailyLimit)];
}

function sequenceFreeSince(): Date {
  return new Date(Date.now() - sequenceConstants.settledAfterMs);
}

function refusalOf({ kind }: OutgoingMessage, err: unknown): LeadMessageFailure | null {
  return kind === LeadMessageKind.step && isLimitReached(err)
    ? LeadMessageFailure.limit_reached
    : failureOf(err);
}

async function prepare(
  message: OutgoingMessage,
  account: AccountAtUnipile,
): Promise<ClaimedPlaces | null> {
  const places = await claimPlaces(dailyLimits(message, account), { id: message.pressId });

  if (places !== null) {
    try {
      await enqueueLooks(message);
    } catch (err) {
      await releasePlaces(places);
      throw err;
    }
  }

  return places;
}

export async function learnFromRefusal(
  failure: LeadMessageFailure,
  { account, err, startedAt }: Refusal,
): Promise<void> {
  const { id, name, provider, providerUserId, unipileAccountId } = account;

  if (failure === LeadMessageFailure.signed_out) {
    await repositories.sendingAccount.saveCheck(id, {
      facts: { name, provider, providerUserId, status: SendingAccountStatus.disconnected },
      startedAt,
      unipileAccountId,
    });
  } else if (failure === LeadMessageFailure.unavailable) {
    reportError(err, { extra: { phase: "lead_message_send", sendingAccountId: id } });

    if (isAccountGone(err)) {
      await enqueue({ type: "sending.look", sendingAccountId: id });
    }
  }
}

function completeInBackground(
  message: OutgoingMessage,
  account: AccountAtUnipile,
  facts: SentFacts,
): void {
  const { complete } = senderOf(message);

  if (complete === undefined) {
    return;
  }

  const saveKnown = async () => {
    const known = await complete(account, facts);

    if (known !== null) {
      await repositories.leadMessage.saveFacts(message, known);
    }
  };

  runInBackground(saveKnown(), { leadMessageId: message.id, phase: "lead_message_facts" });
}

async function isThereAlready(
  message: OutgoingMessage,
  account: AccountAtUnipile,
  lostPresses: readonly LostPress[],
): Promise<boolean> {
  try {
    return await isLostOneThere(message, account, lostPresses);
  } catch (err) {
    throw new NotSentError(LeadMessageFailure.unavailable, err);
  }
}

async function sendOnce(
  message: OutgoingMessage,
  account: AccountAtUnipile,
  repliesTo: ProviderIds | null,
  lostPresses: readonly LostPress[] = [],
): Promise<void> {
  const { leadMessage } = repositories;
  let places: ClaimedPlaces | null;

  try {
    places = await prepare(message, account);
  } catch (err) {
    reportError(err, { extra: { leadMessageId: message.id, phase: "lead_message_prepare" } });
    await leadMessage.markFailed(message, LeadMessageFailure.unavailable);
    return;
  }

  if (places === null) {
    await leadMessage.markFailed(message, LeadMessageFailure.limit_reached);
    return;
  }

  const startedAt = new Date();
  let facts: SentFacts | null;

  try {
    facts = await senderOf(message).send(account, message, repliesTo, async () =>
      isThereAlready(message, account, lostPresses),
    );
  } catch (err) {
    const failure = refusalOf(message, err);

    if (failure === null) {
      reportError(err, { extra: { leadMessageId: message.id, phase: "lead_message_send" } });
      await leadMessage.markUnsure(message, LeadMessageState.unconfirmed);
      return;
    }

    await leadMessage.markFailed(message, failure);
    await reportFailure("lead_message_refused", async () => {
      await releasePlaces(places);
      await learnFromRefusal(failure, { account, err, startedAt });
    });
    return;
  }

  if (facts === null) {
    await reportFailure("lead_message_found", async () => releasePlaces(places), {
      leadMessageId: message.id,
    });
    return;
  }

  await settleSent(message, facts);
  completeInBackground(message, account, facts);
}

export async function pressFirst({
  account,
  leadStepId,
  message,
  previous,
  userId,
}: FirstPress): Promise<void> {
  const before = pressesBefore(previous, message);
  const isClaimed = await repositories.leadMessage.claimFirst({
    ...message,
    ...before,
    after: previous,
    isElsewhere: previous !== null && !isToSamePlace(previous, message.sendTo),
    leadStepId,
    occurredAt: new Date(),
    providerUserId: account.providerUserId,
    sendingAccountId: account.id,
    sequenceFreeSince: sequenceFreeSince(),
    userId,
  });

  if (!isClaimed) {
    return;
  }

  const bounce = previous?.bounces.findLast(({ sendTo }) => isSameAddress(sendTo, message.sendTo));

  if (bounce === undefined) {
    await sendOnce(message, account, null, before.lostPresses);
  } else {
    await repositories.leadMessage.markBounced(message, bounce.failure);
  }
}

export async function pressAnswer({
  account,
  after,
  message,
  occurredAt,
  repliesTo,
  sentBefore,
  unsureSince,
  userId,
}: AnswerPress): Promise<void> {
  const isClaimed = await repositories.leadMessage.claimAnswer({
    ...message,
    after,
    occurredAt,
    providerUserId: account.providerUserId,
    sendingAccountId: account.id,
    sentBefore,
    sequenceFreeSince: sequenceFreeSince(),
    threadId: message.channel === MessageChannel.direct ? repliesTo.threadId : null,
    unsureSince,
    userId,
  });

  if (isClaimed) {
    await sendOnce(message, account, repliesTo);
  }
}

export async function pressStep({
  account,
  claimedAt,
  leadStepId,
  message,
  repliesTo,
  userId,
}: StepPress): Promise<void> {
  const isClaimed = await repositories.leadMessage.claimStep({
    ...message,
    claimedAt,
    leadStepId,
    occurredAt: new Date(),
    providerUserId: account.providerUserId,
    sendingAccountId: account.id,
    threadId: repliesTo?.threadId ?? null,
    userId,
  });

  if (isClaimed) {
    await sendOnce(message, account, repliesTo);
  }
}
