"use client";

import {
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  DocumentDuplicateIcon,
} from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { LeadMessageDto, LeadStatus, MessageChannel } from "@huglead/shared/dtos";
import { Button, Chip, cn, DoubleCheckIcon, Link, Text } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useCopyText, type CopyOutcome } from "../../hooks/useCopyText";
import { useLeadConnection } from "../../hooks/useLeadConnection";
import type { LeadSender } from "../../hooks/useLeadSender";
import { useMarkAnswerSent } from "../../hooks/useMarkAnswerSent";
import { firstNameOf, isAnswered, isBeingChecked } from "../../lib/lead-conversation";
import { messageLink } from "../../lib/lead-labels";
import { firstOn, leadSendingView, offersUndo, readsConnection } from "../../lib/lead-sending";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LeadSendButton } from "./LeadSendButton";
import { MarkSentButton } from "./MarkSentButton";
import { MessageBubble } from "./MessageBubble";
import { UndoSentRow } from "./UndoSentRow";

interface LeadMessageProps {
  changeLead: ChangeLead;
  leadName: string;
  message: LeadMessageDto;
  noRecipientNote: string;
  onMarked: () => void;
  sender: LeadSender;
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

const CONNECT_LABELS: Record<MessageChannel, string> = {
  direct: "Connect LinkedIn to send it from here",
  email: "Connect email to send it from here",
  reply: "Connect LinkedIn to post it from here",
};

interface ConnectLinkProps {
  channel: MessageChannel;
}

function ConnectLink({ channel }: Readonly<ConnectLinkProps>) {
  const { slug } = useActiveOrganization();

  return (
    <Text className="mt-3 text-dense/4.75 text-fg-muted">
      <Link href={routes.organizationSending(slug)}>{CONNECT_LABELS[channel]}</Link>
    </Text>
  );
}

export function LeadMessage({
  changeLead,
  leadName,
  message,
  noRecipientNote,
  onMarked,
  sender,
  status,
}: Readonly<LeadMessageProps>) {
  const { channel, sendTo, sent, subject, text } = message;
  const { copy, outcome, textRef } = useCopyText<HTMLDivElement>();
  const { isLoading: isReadingConnection } = useLeadConnection(sender.lead, {
    address: sendTo,
    enabled: readsConnection(sender.facts, message, status),
  });
  const marking = useMarkAnswerSent(sender.lead);
  const view = leadSendingView({ ...sender.facts, isReadingConnection }, message, status);
  const { action, connection } = view;
  const isJustAccepted = connection === "accepted" && view.line === null;
  const line = isJustAccepted ? `${firstNameOf(leadName)} accepted your request` : view.line;
  const link = messageLink({ channel, sendTo: view.openAt, subject });
  const isSent = sent || view.isSent;
  const { conversation } = sender.facts;
  const lost =
    status !== "ready" && view.offersMarkSent && action?.type === "check"
      ? firstOn(channel, conversation)
      : undefined;
  const isCopyMain =
    action === null &&
    connection === null &&
    !isAnswered(conversation, channel) &&
    !isBeingChecked(conversation, channel);

  return (
    <>
      <MessageBubble message={message} textRef={textRef} />

      {sendTo === null && !isSent ? (
        <Text className="mt-2 text-fg-muted">{noRecipientNote}</Text>
      ) : null}

      <Text
        className={cn(line === null ? "sr-only" : "mt-2 flex items-center gap-1.5 text-fg-soft")}
        role="status"
      >
        {isJustAccepted ? (
          <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-success" strokeWidth={2} />
        ) : null}
        {line}
      </Text>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {action === null ? null : (
          <LeadSendButton action={action} onDone={onMarked} sender={sender} />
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
            color={connection === "asked" ? "primary" : "neutral"}
            href={link.href}
            rel="noopener noreferrer"
            target="_blank"
            variant={connection === "asked" ? "solid" : "outline"}
          >
            {link.label}
            <ArrowTopRightOnSquareIcon aria-hidden="true" />
          </Button>
        )}
        {isSent || connection === "requested" ? (
          <Chip className="ml-auto" color="success">
            {isSent ? "Sent" : "Request sent"}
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
        {lost === undefined ? null : (
          <Button
            className="ml-auto"
            color="neutral"
            failedLabel="Try again"
            onClick={() => marking.mutate({ pressId: lost.pressId }, { onSuccess: onMarked })}
            status={marking.isSuccess ? "idle" : marking.status}
            variant="plain"
          >
            <DoubleCheckIcon className="text-sidebar-icon" />
            Mark as sent
          </Button>
        )}
      </div>

      {view.offersConnect ? <ConnectLink channel={channel} /> : null}

      {sent && status === "contacted" && offersUndo(sender.facts, message) ? (
        <UndoSentRow changeLead={changeLead} onUndone={onMarked} />
      ) : null}

      <Text className={cn(outcome === "refused" ? "mt-2 text-fg-soft" : "sr-only")} role="status">
        {copyNote(outcome)}
      </Text>
    </>
  );
}
