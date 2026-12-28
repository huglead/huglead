"use client";

import { EnvelopeIcon } from "@heroicons/react/24/outline";
import type { SendingAccountDto, SendingAccountKind } from "@huglead/shared/dtos";
import { Button, cn, LinkedInLogo, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { sendingAccountView } from "../../../lib/sending";
import { StatusDot } from "../../StatusDot";

const LABELS: Readonly<Record<SendingAccountKind, string>> = {
  email: "Email",
  linkedin: "LinkedIn",
};

const ICONS: Readonly<Record<SendingAccountKind, ReactNode>> = {
  email: <EnvelopeIcon className="size-4.75 text-fg-soft" />,
  linkedin: <LinkedInLogo className="size-4.75 text-fg-soft" />,
};

interface SendingAccountRowProps {
  account: SendingAccountDto;
  isLeaving: boolean;
  onConnect: () => void;
  onReconnect: () => void;
}

export function SendingAccountRow({
  account,
  isLeaving,
  onConnect,
  onReconnect,
}: Readonly<SendingAccountRowProps>) {
  const { action, dot, note, status } = sendingAccountView(account);
  const label = LABELS[account.kind];

  return (
    <li className="flex items-center gap-3 sm:gap-3.25">
      <span
        className={cn(
          "flex size-9.5 shrink-0 items-center justify-center rounded-note inset-ring",
          "inset-ring-border",
        )}
      >
        {ICONS[account.kind]}
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="text-row/5 font-medium">{label}</Text>
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-2.5 text-label/5 text-fg-muted"
        >
          {dot === null ? (
            <span className="text-pretty">{status}</span>
          ) : (
            <StatusDot display={{ label: status, tone: dot }} />
          )}
          {account.name === null ? null : (
            <span className="min-w-0 wrap-anywhere">{account.name}</span>
          )}
          {note === null ? null : <span className="basis-full text-pretty">{note}</span>}
        </div>
      </div>

      {action === null ? null : (
        <Button
          aria-label={`${action} ${label}`}
          className="shrink-0"
          color="neutral"
          onClick={action === "Connect" ? onConnect : onReconnect}
          size="sm"
          status={isLeaving ? "pending" : "idle"}
          variant="outline"
        >
          {action}
        </Button>
      )}
    </li>
  );
}
