"use client";

import { routes } from "@huglead/shared/constants";
import type { LeadDetailsDto, LeadStatus, TemplateIssueDto } from "@huglead/shared/dtos";
import { cn, Link, Text } from "@huglead/ui";
import { useState } from "react";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import type { OpenLead } from "../../hooks/useOpenLead";
import { shownDraft } from "../../lib/lead-draft";
import { messageChannelLabels } from "../../lib/lead-labels";
import { noRecipientNote } from "../../lib/lead-position";
import { templateIssueLines } from "../../lib/template-labels";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LeadDraft } from "./LeadDraft";
import { LeadMessage } from "./LeadMessage";
import { LeadPanelSection } from "./LeadPanelSection";
import { MarkSentButton } from "./MarkSentButton";
import { MessageTabs } from "./MessageTabs";
import type { OpenedMessage } from "./SentQuestion";
import { UndoSentRow } from "./UndoSentRow";

interface LeadMessagesProps {
  changeLead: ChangeLead;
  lead: LeadDetailsDto;
  openLead: OpenLead;
}

const TITLE = "Suggested message";

function noMessageNote(status: LeadStatus): string {
  switch (status) {
    case "hidden":
      return "This lead works at your company or doesn't match your targeting, so there is no message.";
    case "new":
      return "Huglead is still looking this person up.";
    default:
      return "There is no message for this lead.";
  }
}

interface TemplateIssueNoteProps {
  issue: TemplateIssueDto;
}

function TemplateIssueNote({ issue }: Readonly<TemplateIssueNoteProps>) {
  const { slug } = useActiveOrganization();

  return (
    <Text className="text-fg-muted">
      {templateIssueLines(issue).join(" ")}{" "}
      <Link href={routes.organizationMessages(slug)}>Open the template</Link>
    </Text>
  );
}

interface NoMessageProps {
  changeLead: ChangeLead;
  lead: LeadDetailsDto;
  onSent: () => void;
}

function NoMessage({
  changeLead,
  lead: { status, templateIssue },
  onSent,
}: Readonly<NoMessageProps>) {
  return (
    <>
      {templateIssue === null ? (
        <Text className="text-fg-muted">{noMessageNote(status)}</Text>
      ) : (
        <TemplateIssueNote issue={templateIssue} />
      )}
      {status === "ready" ? (
        <MarkSentButton
          changeLead={changeLead}
          className="mt-1.5 -ml-3.5"
          message={{}}
          onSent={onSent}
        />
      ) : null}
    </>
  );
}

export function LeadMessages({ changeLead, lead, openLead }: Readonly<LeadMessagesProps>) {
  const { messages, status } = lead;
  const [best] = messages;
  const { keepFocus, ref } = useKeepFocus<HTMLElement>();
  const draft = shownDraft(lead, openLead.request);
  const [opened, setOpened] = useState<OpenedMessage | null>(null);

  if (opened !== null && status !== "ready") {
    setOpened(null);
  }

  const retry = () => {
    keepFocus();
    openLead.retry();
  };

  return (
    <LeadPanelSection
      focusRef={ref}
      title={best === undefined || messages.length > 1 ? TITLE : messageChannelLabels[best.channel]}
    >
      {best === undefined && draft === null ? (
        <NoMessage changeLead={changeLead} lead={lead} onSent={keepFocus} />
      ) : null}
      <MessageTabs messages={messages}>
        {(message) => (
          <LeadMessage
            changeLead={changeLead}
            message={message}
            noRecipientNote={noRecipientNote(lead)}
            onMarked={keepFocus}
            onNotSent={() => {
              keepFocus();
              setOpened(null);
            }}
            onOpened={setOpened}
            opened={opened?.channel === message.channel ? opened : null}
            status={status}
          />
        )}
      </MessageTabs>
      {draft === null ? null : (
        <div className={cn(best === undefined ? null : "mt-3")}>
          <LeadDraft onRetry={retry} state={draft}>
            {best === undefined ? (
              <MarkSentButton
                changeLead={changeLead}
                className="ml-auto"
                message={{}}
                onSent={keepFocus}
              />
            ) : null}
          </LeadDraft>
        </div>
      )}
      {status === "contacted" && !messages.some(({ sent }) => sent) ? (
        <UndoSentRow changeLead={changeLead} onUndone={keepFocus} />
      ) : null}
    </LeadPanelSection>
  );
}
