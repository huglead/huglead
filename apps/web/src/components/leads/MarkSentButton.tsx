"use client";

import type { MarkLeadSentBody } from "@huglead/shared/dtos";
import { Button, DoubleCheckIcon } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";

interface MarkSentButtonProps {
  changeLead: ChangeLead;
  className?: string;
  message: MarkLeadSentBody;
}

export function MarkSentButton({
  changeLead: { change, statusOf },
  className,
  message,
}: Readonly<MarkSentButtonProps>) {
  const status = statusOf("mark_sent");

  return (
    <Button
      className={className}
      color="neutral"
      failedLabel="Try again"
      onClick={() => change({ message, type: "mark_sent" })}
      status={status}
      variant="plain"
    >
      {status === "pending" ? null : <DoubleCheckIcon className="text-sidebar-icon" />}
      Mark as sent
    </Button>
  );
}
