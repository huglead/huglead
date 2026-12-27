"use client";

import { ArrowTopRightOnSquareIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import type { LeadMessageDto, LeadStatus } from "@huglead/shared/dtos";
import { Button, Chip, cn, Text } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useCopyText, type CopyOutcome } from "../../hooks/useCopyText";
import { messageLink } from "../../lib/message-link";
import { MarkSentButton } from "./MarkSentButton";
import { MessageBubble } from "./MessageBubble";
import { SentQuestion, type OpenedMessage } from "./SentQuestion";
import { UndoSentRow } from "./UndoSentRow";

interface LeadMessageProps {
  changeLead: ChangeLead;
  message: LeadMessageDto;
  noRecipientNote: string;
  onMarked: () => void;
  onNotSent: () => void;
  onOpened: (message: OpenedMessage) => void;
  opened: OpenedMessage | null;
  status: LeadStatus;
}

const COPIED_LABEL = "Copied";

function copyNote(outcome: CopyOutcome): string {
  switch (outcome) {
    case "copied":
      return COPIED_LABEL;
    case "idle":
      return "";
    case "refused":
      return "Your browser blocked copying. The message is selected, so copy it by hand.";
  }
}

export function LeadMessage({
  changeLead,
  message,
  noRecipientNote,
  onMarked,
  onNotSent,
  onOpened,
  opened,
  status,
}: Readonly<LeadMessageProps>) {
  const { channel, sendTo, sent, text } = message;
  const { copy, outcome, textRef } = useCopyText<HTMLDivElement>();
  const link = messageLink(message);

  const copyAndAsk = () => {
    void copy(text);
    onOpened({ channel, text });
  };

  const openButton =
    link === null ? null : (
      <Button
        color={sent ? "neutral" : "primary"}
        href={link.href}
        onClick={sent ? undefined : copyAndAsk}
        rel="noopener noreferrer"
        target="_blank"
        variant={sent ? "outline" : "solid"}
      >
        {link.label}
        <ArrowTopRightOnSquareIcon aria-hidden="true" />
      </Button>
    );
  const isMainButton = openButton !== null && !sent;

  return (
    <>
      <MessageBubble message={message} textRef={textRef} />

      {sendTo === null && !sent ? (
        <Text className="mt-2 text-fg-muted">{noRecipientNote}</Text>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {isMainButton ? openButton : null}
        <Button
          className="w-24"
          color={isMainButton ? "neutral" : "primary"}
          doneLabel={COPIED_LABEL}
          onClick={() => void copy(text)}
          status={outcome === "copied" ? "success" : "idle"}
          variant={isMainButton ? "outline" : "solid"}
        >
          <DocumentDuplicateIcon aria-hidden="true" />
          Copy
        </Button>
        {isMainButton ? null : openButton}
        {sent ? (
          <Chip className="ml-auto" color="success">
            Sent
          </Chip>
        ) : null}
        {status === "ready" && opened === null ? (
          <MarkSentButton
            changeLead={changeLead}
            className="ml-auto"
            message={{ channel, text }}
            onSent={onMarked}
          />
        ) : null}
      </div>

      <SentQuestion
        changeLead={changeLead}
        message={opened}
        onMarked={onMarked}
        onNotSent={onNotSent}
      />

      {sent && status === "contacted" ? (
        <UndoSentRow changeLead={changeLead} onUndone={onMarked} />
      ) : null}

      <Text className={cn(outcome === "refused" ? "mt-2 text-fg-soft" : "sr-only")} role="status">
        {copyNote(outcome)}
      </Text>
    </>
  );
}
