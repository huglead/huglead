import {
  type LeadMessage,
  LeadMessageKind,
  LeadMessageState,
  type LostPress,
  MessageChannel,
  type OutgoingMessage,
  type PressesBefore,
} from "@huglead/db";
import { isSameLinkedinPost } from "@huglead/shared/utils";
import { isSameAddress } from "./mail-identity.js";

const ON_ITS_WAY: ReadonlySet<LeadMessageState> = new Set([
  LeadMessageState.sending,
  LeadMessageState.unconfirmed,
]);

export function isToSamePlace(
  { channel, sendTo }: Pick<LeadMessage, "channel" | "sendTo">,
  address: string,
): boolean {
  return channel === MessageChannel.reply
    ? isSameLinkedinPost(sendTo, address)
    : isSameAddress(sendTo, address);
}

function unsurePressesOf({
  lostPresses,
  occurredAt: until,
  personId,
  sendTo,
  subject,
  text,
  unsureSince: since,
}: LeadMessage): LostPress[] {
  return since === null
    ? lostPresses
    : [{ personId, sendTo, since, subject, text, until }, ...lostPresses];
}

export function asUnsure(message: LeadMessage): LeadMessage {
  const { lostPresses, occurredAt, state, unsureSince } = message;
  const isLastSettled = lostPresses.length > 0 && !ON_ITS_WAY.has(state);

  return isLastSettled ? message : { ...message, unsureSince: unsureSince ?? occurredAt };
}

export function pressesToFind(message: LeadMessage): LostPress[] {
  return unsurePressesOf(asUnsure(message));
}

export function pressesBefore(
  previous: LeadMessage | null,
  message: Pick<OutgoingMessage, "channel" | "kind" | "sendTo">,
): PressesBefore {
  const lost = previous === null ? [] : unsurePressesOf(previous);
  const toThem = lost.find((press) => isToSamePlace(message, press.sendTo));

  return {
    lostPresses:
      message.kind === LeadMessageKind.first ? lost.filter((press) => press !== toThem) : [],
    personId: toThem?.personId ?? null,
    unsureSince: toThem?.since ?? null,
  };
}
