import { type LeadMessage, LeadMessageState, type PressedMessage, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting.js";
import { enqueueTogether } from "../enqueue.js";
import { messageIdForms } from "./mail-identity.js";
import { senderOf } from "./senders.js";
import { recordNewlySent } from "./settle-sent.js";

const LOOKS_AFTER_MS = [time.ONE_MINUTE, time.FIVE_MINUTES, time.FIFTEEN_MINUTES];
const STOPPED_AFTER_MS = time.TWO_MINUTES;
const LOOKS_LOST_AFTER_MS = 2 * time.TEN_MINUTES;
const CLOCK_DRIFT_MS = time.TWO_MINUTES;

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

export async function lookFor(message: LeadMessage): Promise<boolean> {
  const { channel, occurredAt, sendingAccount, unsureSince } = message;

  if (!sendingAccount?.unipileAccountId || sendingAccount.removedAt !== null) {
    throw new Error("The account that may have sent a message is gone");
  }

  const pressedAt = unsureSince ?? occurredAt;
  const facts = await senderOf(channel).find(sendingAccount.unipileAccountId, message, {
    isTaken: async ({ messageId, unipileMessageId }) =>
      repositories.leadMessage.isHeldByAnother(message, {
        messageIds: messageIdForms(messageId),
        unipileMessageId,
      }),
    since: new Date(pressedAt.getTime() - CLOCK_DRIFT_MS),
  });

  if (facts === null) {
    return false;
  }

  if (await repositories.leadMessage.markFound(message, facts, messageIdForms(facts.messageId))) {
    await recordNewlySent(message);
  }

  return true;
}

export async function settleByLooking(message: LeadMessage): Promise<LookResult> {
  let result: LookResult;

  try {
    result = (await lookFor(message)) ? sent : notFound;
  } catch (err) {
    reportError(err, { extra: { leadMessageId: message.id, phase: "lead_message_look" } });
    result = unchecked;
  }

  if (result !== sent) {
    await repositories.leadMessage.markUnsure(message, result);
  }

  return result;
}
