"use client";

import { Button } from "@huglead/ui";
import type { LeadEmail } from "../../hooks/useLeadEmail";
import type { LeadEmailAction } from "../../lib/lead-email";

interface LeadEmailButtonProps {
  action: LeadEmailAction;
  email: LeadEmail;
  onDone: () => void;
}

const LABELS: Record<LeadEmailAction["type"], string> = {
  check: "Check again",
  reconnect: "Reconnect",
  send: "Send email",
  send_again: "Send again",
  sending: "Sending…",
  waiting: "Send email",
};

export function LeadEmailButton({
  action,
  email: { act, statusOf },
  onDone,
}: Readonly<LeadEmailButtonProps>) {
  return (
    <Button
      disabled={action.type === "waiting"}
      failedLabel="Try again"
      onClick={() => act(action, onDone)}
      status={statusOf(action.type)}
    >
      {LABELS[action.type]}
    </Button>
  );
}
