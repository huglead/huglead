"use client";

import type { MessageChannel } from "@huglead/shared/dtos";
import { Heading, Text } from "@huglead/ui";
import type { AnswerLead } from "../../hooks/useAnswerLead";
import type { LeadSender } from "../../hooks/useLeadSender";
import { type ConversationEntry, conversationView } from "../../lib/lead-conversation";
import { HumanDate } from "../HumanDate";
import { LeadAnswerBox } from "./LeadAnswerBox";
import { MessageBubble } from "./MessageBubble";

interface LeadConversationProps {
  answer: AnswerLead;
  channel: MessageChannel;
  leadName: string;
  onDone: () => void;
  sender: LeadSender;
}

interface ConversationMessageProps {
  entry: ConversationEntry;
}

function ConversationMessage({
  entry: { isFromLead, note, occurredAt, text, title },
}: Readonly<ConversationMessageProps>) {
  return (
    <div>
      <Heading className="mb-2 text-sm/5 font-semibold tracking-normal wrap-anywhere" level={4}>
        {title}{" "}
        <span className="font-normal text-fg-muted">
          <HumanDate format="past" value={occurredAt} />
        </span>
      </Heading>
      {text === "" ? null : (
        <MessageBubble message={{ subject: null, text }} tone={isFromLead ? "accent" : "neutral"} />
      )}
      {note === null ? null : <Text className="mt-2 text-fg-muted">{note}</Text>}
    </div>
  );
}

export function LeadConversation({
  answer,
  channel,
  leadName,
  onDone,
  sender,
}: Readonly<LeadConversationProps>) {
  const view = conversationView({ ...sender.facts, ...answer }, channel, leadName);

  if (view === null) {
    return null;
  }

  const { box, entries, note } = view;

  return (
    <div className="mt-5">
      <div aria-label="Conversation" className="space-y-4" role="log">
        {entries.map((entry) => (
          <ConversationMessage entry={entry} key={entry.id} />
        ))}
      </div>
      {note === null ? null : <Text className="mt-3 text-fg-soft">{note}</Text>}
      {box === null ? null : (
        <LeadAnswerBox answer={answer} box={box} onDone={onDone} sender={sender} />
      )}
    </div>
  );
}
