"use client";

import { Button } from "@huglead/ui";
import type { LeadSender } from "../../hooks/useLeadSender";
import type { LeadSendingAction } from "../../lib/lead-sending";
import { sendButtonFaces } from "./send-button-faces";

interface LeadSendButtonProps {
  action: LeadSendingAction;
  onDone: () => void;
  sender: LeadSender;
}

type OtherAction = Exclude<LeadSendingAction["type"], "send" | "waiting">;

const OTHER_LABELS: Record<OtherAction, string> = {
  check: "Check again",
  reconnect: "Reconnect",
  send_again: "Send again",
  sending: "Sending…",
};

const COMMENT_LABELS: Record<OtherAction, string> = {
  ...OTHER_LABELS,
  send_again: "Post again",
  sending: "Posting…",
};

export function LeadSendButton({
  action,
  onDone,
  sender: { act, statusOf },
}: Readonly<LeadSendButtonProps>) {
  const { channel, type } = action;
  const { icon: Icon, label } = sendButtonFaces[channel];
  const isFirstSend = type === "send" || type === "waiting";
  const otherLabels = channel === "reply" ? COMMENT_LABELS : OTHER_LABELS;

  return (
    <Button
      disabled={type === "waiting"}
      failedLabel="Try again"
      onClick={() => act(action, onDone)}
      status={statusOf(action)}
    >
      {isFirstSend ? <Icon aria-hidden="true" /> : null}
      {isFirstSend ? label : otherLabels[type]}
    </Button>
  );
}
