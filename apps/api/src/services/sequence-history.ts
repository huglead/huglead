import {
  type LeadMessage,
  LeadMessageDirection,
  type LeadStep,
  LeadStepAnswer,
  LeadStepSkip,
  LeadStepState,
  MessageChannel,
  SequenceOutcome,
  type SequencePlaceOfLead,
  SequenceStepType,
} from "@huglead/db";
import type { SequenceEventDto } from "@huglead/shared/dtos";
import { withoutQuotes } from "../engine/sending/conversation.js";

interface SequenceWay {
  messages: readonly LeadMessage[];
  place: SequencePlaceOfLead;
  steps: readonly LeadStep[];
}

function whatHappenedAt(
  { doneAt, id, skippedFor, state, type }: LeadStep,
  message: LeadMessage | undefined,
): SequenceEventDto[] {
  if (doneAt === null) {
    return [];
  }

  const event = { id, at: doneAt.toISOString() };

  if (state === LeadStepState.known) {
    return [{ ...event, kind: "known" }];
  }

  if (skippedFor === null) {
    return [
      {
        ...event,
        kind: "done",
        type,
        subject: message?.subject ?? null,
        text: message?.text || null,
      },
    ];
  }

  // Their invitation says already that they accepted it.
  return skippedFor === LeadStepSkip.connected
    ? []
    : [{ ...event, kind: "skipped", type, reason: skippedFor }];
}

function answerTo({ answer, answeredAt, id, type }: LeadStep): SequenceEventDto[] {
  if (answeredAt === null) {
    return [];
  }

  const event = { id: `${id}:answer`, at: answeredAt.toISOString() };

  switch (answer) {
    case LeadStepAnswer.accepted:
      return [{ ...event, kind: "accepted" }];
    case LeadStepAnswer.bounced:
      return [{ ...event, kind: "bounced" }];
    case LeadStepAnswer.expired:
      return type === SequenceStepType.connect ? [{ ...event, kind: "declined" }] : [];
    default:
      return [];
  }
}

/** Nothing counts that a colleague got, or that came before the sequence or after it. */
function isReply(
  { direction, isAutomatic, occurredAt, sendingAccount }: LeadMessage,
  { place: { endedAt, enteredAt }, steps }: SequenceWay,
): boolean {
  const isToSender =
    sendingAccount === null || steps.some(({ senderId }) => senderId === sendingAccount.userId);

  return (
    direction === LeadMessageDirection.incoming &&
    !isAutomatic &&
    isToSender &&
    occurredAt >= enteredAt &&
    (endedAt === null || occurredAt <= endedAt)
  );
}

function toReply({ channel, id, occurredAt, text }: LeadMessage): SequenceEventDto {
  return {
    id,
    at: occurredAt.toISOString(),
    kind: "replied",
    text: channel === MessageChannel.email ? withoutQuotes(text) : text,
  };
}

function endOf({ endedAt, leadId, outcome }: SequencePlaceOfLead): SequenceEventDto[] {
  return endedAt === null
    ? []
    : [
        {
          id: leadId,
          at: endedAt.toISOString(),
          kind: outcome === SequenceOutcome.stopped ? "stopped" : "finished",
        },
      ];
}

/** Everything that happened to a lead in their sequence, and nothing that didn't belong to it. */
export function historyOf(way: SequenceWay): SequenceEventDto[] {
  const { messages, place, steps } = way;
  const sent = new Map(messages.map((message) => [message.leadStepId, message]));

  return [
    ...steps.flatMap((step) => [...whatHappenedAt(step, sent.get(step.id)), ...answerTo(step)]),
    ...messages.filter((message) => isReply(message, way)).map(toReply),
    ...endOf(place),
  ].toSorted((one, other) => one.at.localeCompare(other.at));
}
