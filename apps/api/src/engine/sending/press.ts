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
  NO_PLACES,
  type PlaceLimit,
  releasePlaces,
} from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { isSequenceOn } from "../../lib/feature-flags.js";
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

/** `refused` when somebody else was first, `failed` when nothing went out. */
export type PressResult = "failed" | "out" | "refused";

interface Refusal {
  account: AccountAtUnipile;
  err: unknown;
  startedAt: Date;
}

/**
 * A step comes with its own place. An answer takes one that a sequence would else use, and goes out
 * without one when none is left.
 */
async function placesFor({ account, message, userId }: Press): Promise<ClaimedPlaces | null> {
  const { kind, pressId: id } = message;
  const ofToday: PlaceLimit[] = [dailyLimitOf(account, senderOf(message).dailyLimit)];

  if (kind !== LeadMessageKind.answer && kind !== LeadMessageKind.step) {
    return claimPlaces(ofToday, { id });
  }

  const places =
    kind === LeadMessageKind.answer && (await isSequenceOn(userId))
      ? await claimPlaces(ofToday, { id })
      : null;

  return places ?? NO_PLACES;
}

function sequenceFreeSince(): Date {
  return new Date(Date.now() - sequenceConstants.settledAfterMs);
}

function refusalOf({ kind }: OutgoingMessage, err: unknown): LeadMessageFailure | null {
  return kind === LeadMessageKind.step && isLimitReached(err)
    ? LeadMessageFailure.limit_reached
    : failureOf(err);
}

async function prepare(press: Press): Promise<ClaimedPlaces | null> {
  const places = await placesFor(press);

  if (places !== null) {
    try {
      await enqueueLooks(press.message);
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
  press: Press,
  repliesTo: ProviderIds | null,
  lostPresses: readonly LostPress[] = [],
): Promise<PressResult> {
  const { account, message } = press;
  const { leadMessage } = repositories;
  let places: ClaimedPlaces | null;

  try {
    places = await prepare(press);
  } catch (err) {
    reportError(err, { extra: { leadMessageId: message.id, phase: "lead_message_prepare" } });
    await leadMessage.markFailed(message, LeadMessageFailure.unavailable);
    return "failed";
  }

  if (places === null) {
    await leadMessage.markFailed(message, LeadMessageFailure.limit_reached);
    return "failed";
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
      return "out";
    }

    await leadMessage.markFailed(message, failure);
    await reportFailure("lead_message_refused", async () => {
      await releasePlaces(places);
      await learnFromRefusal(failure, { account, err, startedAt });
    });
    return "failed";
  }

  if (facts === null) {
    await reportFailure("lead_message_found", async () => releasePlaces(places), {
      leadMessageId: message.id,
    });
    return "out";
  }

  await settleSent(message, facts);
  completeInBackground(message, account, facts);
  return "out";
}

/** Whether a press was refused because a sequence sends to the lead at this moment. */
export async function isSequenceSending(leadId: string): Promise<boolean> {
  return repositories.leadMessage.isHeldBySequence(leadId, {
    sequenceFreeSince: sequenceFreeSince(),
  });
}

export async function pressFirst({
  account,
  leadStepId,
  message,
  previous,
  userId,
}: FirstPress): Promise<PressResult> {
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
    return "refused";
  }

  const bounce = previous?.bounces.findLast(({ sendTo }) => isSameAddress(sendTo, message.sendTo));

  if (bounce === undefined) {
    return sendOnce({ account, message, userId }, null, before.lostPresses);
  }

  await repositories.leadMessage.markBounced(message, bounce.failure);
  return "failed";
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
}: AnswerPress): Promise<PressResult> {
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

  return isClaimed ? sendOnce({ account, message, userId }, repliesTo) : "refused";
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
    await sendOnce({ account, message, userId }, repliesTo);
  }
}
