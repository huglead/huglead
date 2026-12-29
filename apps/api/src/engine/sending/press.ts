import {
  type AccountAtUnipile,
  LeadMessageFailure,
  LeadMessageState,
  type OutgoingMessage,
  type ProviderIds,
  repositories,
  SendingAccountStatus,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { runInBackground } from "../../lib/background.js";
import { type ClaimedPlaces, claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { enqueue } from "../enqueue.js";
import { reportFailure } from "../report-failure.js";
import { isAccountGone } from "../vendors/unipile.js";
import { enqueueLooks } from "./look-up.js";
import { failureOf } from "./refusal.js";
import { senderOf } from "./senders.js";
import { settleSent } from "./settle-sent.js";

export interface Press {
  account: AccountAtUnipile;
  after: string | null;
  message: OutgoingMessage;
  userId: string;
}

interface Refusal {
  account: AccountAtUnipile;
  err: unknown;
  startedAt: Date;
}

function placeKey({ channel }: OutgoingMessage, { id, providerUserId }: AccountAtUnipile): string {
  return `sending:${channel}:${providerUserId ?? id}`;
}

async function prepare(
  message: OutgoingMessage,
  account: AccountAtUnipile,
): Promise<ClaimedPlaces | null> {
  const limit = {
    count: senderOf(message.channel).dailyLimit,
    key: placeKey(message, account),
    lifetimeMs: time.ONE_DAY,
  };
  const places = await claimPlaces([limit], { id: message.pressId });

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

async function learnFromRefusal(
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
  { unipileAccountId }: AccountAtUnipile,
  ids: ProviderIds,
): void {
  const complete = async () => {
    const known = await senderOf(message.channel).complete(unipileAccountId, ids);

    if (known !== null) {
      await repositories.leadMessage.saveIds(message, known);
    }
  };

  runInBackground(complete(), { leadMessageId: message.id, phase: "lead_message_ids" });
}

async function sendOnce(message: OutgoingMessage, account: AccountAtUnipile): Promise<void> {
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
  let ids: ProviderIds;

  try {
    ids = await senderOf(message.channel).send(account.unipileAccountId, message);
  } catch (err) {
    const failure = failureOf(err);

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

  await settleSent(message, ids);
  completeInBackground(message, account, ids);
}

export async function press({ account, after, message, userId }: Press): Promise<void> {
  const isClaimed = await repositories.leadMessage.claimFirst({
    ...message,
    after,
    occurredAt: new Date(),
    sendingAccountId: account.id,
    userId,
  });

  if (isClaimed) {
    await sendOnce(message, account);
  }
}
