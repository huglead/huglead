"use client";

import { ArrowTopRightOnSquareIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { LeadMessageDto, LeadStatus } from "@huglead/shared/dtos";
import { Button, Chip, cn, Link, Text } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useCopyText, type CopyOutcome } from "../../hooks/useCopyText";
import type { LeadEmail } from "../../hooks/useLeadEmail";
import { isAnswered } from "../../lib/lead-conversation";
import { leadEmailView, offersUndo } from "../../lib/lead-email";
import { messageLink } from "../../lib/lead-labels";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LeadEmailButton } from "./LeadEmailButton";
import { MarkSentButton } from "./MarkSentButton";
import { MessageBubble } from "./MessageBubble";
import { UndoSentRow } from "./UndoSentRow";

interface LeadMessageProps {
  changeLead: ChangeLead;
  email: LeadEmail;
  message: LeadMessageDto;
  noRecipientNote: string;
  onMarked: () => void;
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

function ConnectEmailLink() {
  const { slug } = useActiveOrganization();

  return (
    <Text className="mt-3 text-dense/4.75 text-fg-muted">
      <Link href={routes.organizationSending(slug)}>Connect email to send it from here</Link>
    </Text>
  );
}

export function LeadMessage({
  changeLead,
  email,
  message,
  noRecipientNote,
  onMarked,
  status,
}: Readonly<LeadMessageProps>) {
  const { channel, sendTo, sent, text } = message;
  const { copy, outcome, textRef } = useCopyText<HTMLDivElement>();
  const view = leadEmailView(email.facts, message, status);
  const { action, line } = view;
  const link = view.offersOpen ? messageLink(message) : null;
  const isSent = sent || view.isSent;
  const isCopyMain = action === null && !isAnswered(email.facts.conversation, channel);

  return (
    <>
      <MessageBubble message={message} textRef={textRef} />

      {sendTo === null && !isSent ? (
        <Text className="mt-2 text-fg-muted">{noRecipientNote}</Text>
      ) : null}

      {channel === "email" ? (
        <Text className={cn(line === null ? "sr-only" : "mt-2 text-fg-soft")} role="status">
          {line}
        </Text>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {action === null ? null : (
          <LeadEmailButton action={action} email={email} onDone={onMarked} />
        )}
        <Button
          className="w-24"
          color={isCopyMain ? "primary" : "neutral"}
          doneLabel={COPIED_LABEL}
          onClick={() => void copy(text)}
          status={outcome === "copied" ? "success" : "idle"}
          variant={isCopyMain ? "solid" : "outline"}
        >
          <DocumentDuplicateIcon aria-hidden="true" />
          Copy
        </Button>
        {link === null ? null : (
          <Button
            color="neutral"
            href={link.href}
            rel="noopener noreferrer"
            target="_blank"
            variant="outline"
          >
            {link.label}
            <ArrowTopRightOnSquareIcon aria-hidden="true" />
          </Button>
        )}
        {isSent ? (
          <Chip className="ml-auto" color="success">
            Sent
          </Chip>
        ) : null}
        {status === "ready" && view.offersMarkSent ? (
          <MarkSentButton
            changeLead={changeLead}
            className="ml-auto"
            message={{ channel, text }}
            onSent={onMarked}
          />
        ) : null}
      </div>

      {view.offersConnect ? <ConnectEmailLink /> : null}

      {sent && status === "contacted" && offersUndo(email.facts, channel) ? (
        <UndoSentRow changeLead={changeLead} onUndone={onMarked} />
      ) : null}

      <Text className={cn(outcome === "refused" ? "mt-2 text-fg-soft" : "sr-only")} role="status">
        {copyNote(outcome)}
      </Text>
    </>
  );
}
