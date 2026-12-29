"use client";

import { productLimits } from "@huglead/shared/constants";
import { Button, cn, Text, Textarea } from "@huglead/ui";
import { useId } from "react";
import type { AnswerLead } from "../../hooks/useAnswerLead";
import type { LeadSender } from "../../hooks/useLeadSender";
import { type AnswerAction, type AnswerBox, draftOf } from "../../lib/lead-conversation";

interface LeadAnswerBoxProps {
  answer: AnswerLead;
  box: AnswerBox;
  onDone: () => void;
  sender: LeadSender;
}

const LABELS: Record<AnswerAction["type"], string> = {
  check: "Check again",
  reconnect: "Reconnect",
  send: "Send reply",
  send_again: "Send again",
  sending: "Sending…",
  waiting: "Send reply",
};

const WRITE = "Write your answer";

export function LeadAnswerBox({
  answer,
  box: { action, isLocked, line, recipient, text },
  onDone,
  sender: { act, facts, statusOf },
}: Readonly<LeadAnswerBoxProps>) {
  const recipientId = useId();

  const press = (pressed: AnswerAction) => {
    if ("answer" in pressed) {
      answer.send(pressed.answer, onDone);
    } else {
      act({ channel: "email", type: pressed.type }, onDone);
    }
  };

  return (
    <div className="mt-4">
      <Textarea
        aria-describedby={recipient === null ? undefined : recipientId}
        aria-label={WRITE}
        className="field-sizing-content max-h-80 read-only:text-fg-muted"
        maxLength={productLimits.sentText.MAX_LENGTH}
        onChange={({ target }) => answer.write(draftOf(target.value, facts.conversation))}
        placeholder={WRITE}
        readOnly={isLocked}
        rows={2}
        size="sm"
        value={text}
      />

      {recipient === null ? null : (
        <Text className="mt-2 wrap-anywhere text-fg-muted" id={recipientId}>
          Goes to {recipient}
        </Text>
      )}

      <Text className={cn(line === null ? "sr-only" : "mt-2 text-fg-soft")} role="status">
        {line}
      </Text>

      {action === null ? null : (
        <Button
          className="mt-3"
          disabled={action.type === "waiting"}
          failedLabel="Try again"
          onClick={() => press(action)}
          status={statusOf({ channel: "email", type: action.type })}
        >
          {LABELS[action.type]}
        </Button>
      )}
    </div>
  );
}
