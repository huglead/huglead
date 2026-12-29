import {
  type LeadMessage,
  LeadMessageState,
  type LostPress,
  MessageChannel,
  type PressedMessage,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting.js";
import { enqueueTogether } from "../enqueue.js";
import { asUnsure, isToSamePlace, pressesToFind } from "./lost-presses.js";
import { messageIdForms } from "./mail-identity.js";
import { searchFor } from "./message-search.js";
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

export function canLookUp(
  { sendingAccount }: Pick<LeadMessage, "sendingAccount">,
  userId: string,
): boolean {
  return (
    sendingAccount?.userId === userId &&
    sendingAccount.removedAt === null &&
    sendingAccount.unipileAccountId !== null
  );
}

export function mayGoElsewhere(message: LeadMessage, sendTo: string): boolean {
  return (
    message.channel === MessageChannel.reply &&
    OPEN_FOR_ANOTHER_POST.has(currentStateOf(message, new Date())) &&
    !isToSamePlace(message, sendTo)
  );
}

function reportFailedLook(err: unknown, { id: leadMessageId }: LeadMessage): void {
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
  message: LeadMessage,
  press: LostPress,
  stillLost: readonly LostPress[],
): Promise<boolean> {
  const { sendingAccount } = message;

  if (!sendingAccount?.unipileAccountId || sendingAccount.removedAt !== null) {
    throw new Error("The account that may have sent a message is gone");
  }

  const pressed = { ...message, ...press };
  const facts = await senderOf(message).find(
    { ...sendingAccount, unipileAccountId: sendingAccount.unipileAccountId },
    pressed,
    searchFor(message, press.since),
  );

  if (facts === null) {
    return false;
  }

  const messageIds = messageIdForms(facts.messageId);

  if (await repositories.leadMessage.markFound(message, { facts, messageIds, press, stillLost })) {
    await recordNewlySent(pressed);
  }

  return true;
}

export async function lookFor(message: LeadMessage): Promise<boolean> {
  const presses = pressesToFind(message);
  const failures: unknown[] = [];

  for (const press of presses) {
    const others = presses.filter((other) => other !== press);

    try {
      if (await isFoundAt(message, press, others)) {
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

export async function settleByLooking(message: LeadMessage): Promise<LookResult> {
  let result: LookResult;

  try {
    result = (await lookFor(message)) ? sent : notFound;
  } catch (err) {
    reportFailedLook(err, message);
    result = unchecked;
  }

  if (result !== sent) {
    await repositories.leadMessage.markUnsure(message, result);
  }

  return result;
}

export async function settleBeforeElsewhere(
  message: LeadMessage,
  sendTo: string,
): Promise<LeadMessage | undefined> {
  const { channel } = message;
  const presses = pressesToFind(message);
  const earlier = presses.find((press) => isToSamePlace({ channel, sendTo }, press.sendTo));
  let last = asUnsure(message);

  if (earlier !== undefined) {
    const { since: unsureSince, ...press } = earlier;
    const lostPresses = presses.filter((other) => other !== earlier);

    if (!(await repositories.leadMessage.bringBack(message, earlier, lostPresses))) {
      return undefined;
    }

    last = { ...message, ...press, lostPresses, state: unchecked, unsureSince };
  }

  return { ...last, state: await settleByLooking(last) };
}
