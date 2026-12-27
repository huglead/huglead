"use client";

import type { LeadMessageDto } from "@huglead/shared/dtos";
import { Button, cn } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";

export type OpenedMessage = Pick<LeadMessageDto, "channel" | "text">;

interface SentQuestionProps {
  changeLead: ChangeLead;
  message: OpenedMessage | null;
  onMarked: () => void;
  onNotSent: () => void;
}

export function SentQuestion({
  changeLead: { change, statusOf },
  message,
  onMarked,
  onNotSent,
}: Readonly<SentQuestionProps>) {
  const status = statusOf("mark_sent");

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1 text-dense/4.75 text-fg-muted",
        message === null ? null : "mt-3",
      )}
    >
      <span role="status">{message === null ? null : "Did you send it?"}</span>
      {message === null ? null : (
        <>
          <Button
            className="ml-1"
            failedLabel="Try again"
            onClick={() => change({ message, type: "mark_sent" }, { onSuccess: onMarked })}
            size="xs"
            status={status}
            variant="secondary"
          >
            Yes, mark as sent
          </Button>
          <Button
            color="neutral"
            disabled={status === "pending"}
            onClick={onNotSent}
            size="xs"
            variant="plain"
          >
            Not yet
          </Button>
        </>
      )}
    </div>
  );
}
