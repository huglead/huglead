"use client";

import { Button } from "@huglead/ui";
import type { LeadSender } from "../../hooks/useLeadSender";
import type { LeadSendingAction } from "../../lib/lead-sending";
import type { SendingChannel } from "../../lib/sending-lines";

interface LeadSendButtonProps {
  action: LeadSendingAction;
  onDone: () => void;
  sender: LeadSender;
}

const RECOVERY_LABELS = { check: "Check again", reconnect: "Reconnect" };

const LABELS: Record<SendingChannel, Record<LeadSendingAction["type"], string>> = {
  email: {
    ...RECOVERY_LABELS,
    send: "Send email",
    send_again: "Send again",
    sending: "Sending…",
    waiting: "Send email",
  },
  reply: {
    ...RECOVERY_LABELS,
    send: "Post comment",
    send_again: "Post again",
    sending: "Posting…",
    waiting: "Post comment",
  },
};

export function LeadSendButton({
  action,
  onDone,
  sender: { act, statusOf },
}: Readonly<LeadSendButtonProps>) {
  return (
    <Button
      disabled={action.type === "waiting"}
      failedLabel="Try again"
      onClick={() => act(action, onDone)}
      status={statusOf(action)}
    >
      {LABELS[action.channel][action.type]}
    </Button>
  );
}
