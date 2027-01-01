import {
  type AccountAtUnipile,
  type AccountIdentity,
  type LeadMessage,
  LeadMessageState,
  type LostPress,
  MessageChannel,
  type OutgoingMessage,
  type PressedMessage,
  repositories,
  type SentFacts,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting.js";
import { enqueueTogether } from "../enqueue.js";
import { UnipileError } from "../vendors/unipile.js";
import { asUnsure, isToSamePlace, pressesToFind } from "./lost-presses.js";
import { messageIdForms } from "./mail-identity.js";
import { othersWithoutCopy, searchFor } from "./message-search.js";
import type { LostMessage, SendingFrom } from "./message-sender.js";
import { senderOf } from "./senders.js";
import { recordNewlySent } from "./settle-sent.js";

const LOOKS_AFTER_MS = [time.ONE_MINUTE, time.FIVE_MINUTES, time.FIFTEEN_MINUTES];
const STOPPED_AFTER_MS = time.TWO_MINUTES;
const LOOKS_LOST_AFTER_MS = 2 * time.TEN_MINUTES;

const OPEN_FOR_ANOTHER_POST: ReadonlySet<LeadMessageState> = new Set([
  LeadMessageState.not_found,
  LeadMessageState.unchecked,
]);

type LookResult = Extract<LeadMessageState, "not_found" | "sent" | "unchecked">;

type LookedForMessage = LostMessage & Pick<LeadMessage, "state">;

const { not_found: notFound, sending, sent, unchecked, unconfirmed } = LeadMessageState;

export function currentStateOf(
  { occurredAt, state }: Pick<LeadMessage, "occurredAt" | "state">,
  now: Date,
): LeadMessageState {
  if (state !== sending && state !== unconfirmed) {
    return state;
  }

  const age = now.getTime() - occurredAt.getTime();

  if (age >= LOOKS_LOST_AFTER_MS) {
    return unchecked;
  }

  return age >= STOPPED_AFTER_MS ? unconfirmed : state;
}

export function isFrom(
  { providerUserId, sendingAccountId }: Pick<LeadMessage, "providerUserId" | "sendingAccountId">,
  account: AccountIdentity,
): boolean {
  return providerUserId === null || account.providerUserId === null
    ? account.id === sendingAccountId
    : account.providerUserId === providerUserId;
}

export function accountOf(
  message: LeadMessage,
  accounts: readonly AccountAtUnipile[],
): AccountAtUnipile | null {
  return accounts.find((account) => isFrom(message, account)) ?? null;
}

export function mayGoElsewhere(message: LeadMessage, sendTo: string): boolean {
  return (
    message.channel === MessageChannel.reply &&
    OPEN_FOR_ANOTHER_POST.has(currentStateOf(message, new Date())) &&
    !isToSamePlace(message, sendTo)
  );
}

function reportFailedLook(err: unknown, { id: leadMessageId }: PressedMessage): void {
  reportError(err, { extra: { leadMessageId, phase: "lead_message_look" } });
}

export async function enqueueLooks({ id, pressId }: PressedMessage): Promise<void> {
  await enqueueTogether(
    LOOKS_AFTER_MS.map((delayMs, look) => ({
      body: {
        type: "message.look",
        leadMessageId: id,
        pressId,
        isLast: look === LOOKS_AFTER_MS.length - 1,
      },
      delaySeconds: delayMs / time.ONE_SECOND,
    })),
  );
}

async function isFoundAt(
  message: LookedForMessage,
  account: SendingFrom,
  press: LostPress,
  stillLost: readonly LostPress[],
): Promise<boolean> {
  const pressed = { ...message, ...press };
  const search = await searchFor(message, account, press);
  const facts = await senderOf(message).find(account, pressed, search);

  if (facts === null) {
    return false;
  }

  const messageIds = messageIdForms(facts.messageId);
  const found = { account, facts, messageIds, press, stillLost };

  if (await repositories.leadMessage.markFound(message, found)) {
    await recordNewlySent(pressed);
  }

  return true;
}

export async function isLostOneThere(
  message: OutgoingMessage,
  account: SendingFrom,
  lostPresses: readonly LostPress[],
): Promise<boolean> {
  const { sendTo } = message;
  const pressed = { ...message, personId: null, state: sending, threadId: null };

  for (const press of lostPresses) {
    const others = lostPresses.filter((other) => other !== press);
    let isFound: boolean;

    try {
      isFound = await isFoundAt(pressed, account, { ...press, sendTo }, others);
    } catch (err) {
      reportFailedLook(err, message);
      isFound = await isFoundAt(pressed, account, press, others);
    }

    if (isFound) {
      return true;
    }
  }

  return false;
}

export async function lookFor(message: LeadMessage, account: SendingFrom | null): Promise<boolean> {
  if (account === null) {
    throw new Error("The account that may have sent a message is gone");
  }

  const presses = pressesToFind(message);
  const failures: unknown[] = [];

  for (const press of presses) {
    const others = presses.filter((other) => other !== press);

    try {
      if (await isFoundAt(message, account, press, others)) {
        return true;
      }
    } catch (err) {
      if (message.channel === MessageChannel.reply && !isToSamePlace(message, press.sendTo)) {
        reportFailedLook(err, message);
      } else {
        failures.push(err);
      }
    }
  }

  if (failures.length > 0) {
    throw failures[0];
  }

  return false;
}

/** Looks once for the copy of a sent message that the provider never named, and keeps its ids. */
export async function findCopyOf(
  message: LeadMessage,
  account: SendingFrom,
): Promise<SentFacts | null> {
  const { id, occurredAt } = message;
  const search = await searchFor(message, account, { since: occurredAt, until: occurredAt });
  let facts: SentFacts | null;

  try {
    facts = await senderOf(message).find(account, message, search);
  } catch (err) {
    if (err instanceof UnipileError) {
      throw err;
    }

    reportFailedLook(err, message);
    return null;
  }

  if (facts?.unipileMessageId != null) {
    await repositories.leadMessage.saveFacts(message, facts);
    await repositories.leadMessage.saveMovedId(id, facts.unipileMessageId);
  }

  return facts;
}

async function lookForThoseBefore(message: LeadMessage, account: SendingFrom): Promise<void> {
  const others = await othersWithoutCopy(message);
  const before = others.filter(
    (other) =>
      other.kind === message.kind &&
      other.state === notFound &&
      other.occurredAt < message.occurredAt &&
      isFrom(other, account),
  );

  for (const other of before.toReversed()) {
    try {
      await lookFor(other, account);
    } catch (err) {
      reportFailedLook(err, other);
    }
  }
}

export async function settleByLooking(
  message: LeadMessage,
  account: SendingFrom | null,
): Promise<LookResult> {
  let result: LookResult;

  try {
    result = (await lookFor(message, account)) ? sent : notFound;
  } catch (err) {
    reportFailedLook(err, message);
    result = unchecked;
  }

  if (result !== sent) {
    await repositories.leadMessage.markUnsure(message, result);
  }

  if (result !== unchecked && account !== null) {
    await lookForThoseBefore(message, account);
  }

  return result;
}

export async function settleBeforeElsewhere(
  message: LeadMessage,
  account: SendingFrom,
  sendTo: string,
): Promise<LeadMessage | undefined> {
  const { channel } = message;
  const presses = pressesToFind(message);
  const earlier = presses.find((press) => isToSamePlace({ channel, sendTo }, press.sendTo));

  if (earlier === undefined) {
    const last = asUnsure(message);
    return { ...last, state: await settleByLooking(last, account) };
  }

  const { since: unsureSince, until: occurredAt, ...press } = earlier;
  const lostPresses = presses.filter((other) => other !== earlier);

  if (await repositories.leadMessage.bringBack(message, earlier, lostPresses)) {
    await settleByLooking(
      { ...message, ...press, lostPresses, occurredAt, state: unchecked, unsureSince },
      account,
    );
  }

  return undefined;
}
