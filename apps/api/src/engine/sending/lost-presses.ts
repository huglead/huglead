import {
  type LeadMessage,
  LeadMessageKind,
  LeadMessageState,
  type LostPress,
  type OutgoingMessage,
  type PressesBefore,
} from "@huglead/db";
import { isSameAddress } from "./mail-identity.js";

const ON_ITS_WAY: ReadonlySet<LeadMessageState> = new Set([
  LeadMessageState.sending,
  LeadMessageState.unconfirmed,
]);

function unsurePressesOf({
  lostPresses,
  personId,
  sendTo,
  subject,
  text,
  unsureSince: since,
}: LeadMessage): LostPress[] {
  return since === null
    ? lostPresses
    : [{ personId, sendTo, since, subject, text }, ...lostPresses];
}

export function pressesToFind(message: LeadMessage): LostPress[] {
  const { lostPresses, occurredAt, state, unsureSince } = message;
  const isLastSettled = lostPresses.length > 0 && !ON_ITS_WAY.has(state);

  return unsurePressesOf(
    isLastSettled ? message : { ...message, unsureSince: unsureSince ?? occurredAt },
  );
}

export function pressesBefore(
  previous: LeadMessage | null,
  { kind, sendTo }: Pick<OutgoingMessage, "kind" | "sendTo">,
): PressesBefore {
  const lost = previous === null ? [] : unsurePressesOf(previous);
  const toThem = lost.find((press) => isSameAddress(press.sendTo, sendTo));

  return {
    lostPresses: kind === LeadMessageKind.first ? lost.filter((press) => press !== toThem) : [],
    personId: toThem?.personId ?? null,
    unsureSince: toThem?.since ?? null,
  };
}
