"use client";

import { routes } from "@huglead/shared/constants";
import type { LeadDetailsDto, TemplateIssueDto } from "@huglead/shared/dtos";
import { Button, cn, Heading, Link, Text } from "@huglead/ui";
import type { LeadAnswers } from "../../hooks/useAnswerLead";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import type { LeadSender } from "../../hooks/useLeadSender";
import type { OpenLead } from "../../hooks/useOpenLead";
import { campaignHref, leadInSequenceHref } from "../../lib/campaigns";
import { type AnswerChannel, preferredChannel } from "../../lib/lead-conversation";
import { shownDraft } from "../../lib/lead-draft";
import { messageChannelLabels } from "../../lib/lead-labels";
import { noRecipientNote } from "../../lib/lead-position";
import { offersUndo } from "../../lib/lead-sending";
import { templateIssueLines } from "../../lib/template-labels";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LeadConversation } from "./LeadConversation";
import { LeadDraft } from "./LeadDraft";
import { LeadMessage } from "./LeadMessage";
import { LeadPanelSection } from "./LeadPanelSection";
import { MarkSentButton } from "./MarkSentButton";
import { MessageTabs } from "./MessageTabs";
import { UndoSentRow } from "./UndoSentRow";

interface LeadMessagesProps {
  answers: LeadAnswers;
  changeLead: ChangeLead;
  lead: LeadDetailsDto;
  openLead: OpenLead;
  sender: LeadSender;
}

const ANSWERED_HERE: readonly AnswerChannel[] = ["email", "direct"];

function noMessageNote({
  sequence,
  status,
}: Pick<LeadDetailsDto, "sequence" | "status">): string | null {
  switch (status) {
    case "hidden":
      return "This lead works at your company or a competitor, doesn't match your targeting, or has a throwaway or suspended Reddit account, so there is no message.";
    case "new":
      return "Huglead is still looking this person up.";
    default:
      return sequence == null ? "There is no message for this lead." : null;
  }
}

interface TemplateIssueNoteProps {
  campaignId: string;
  issue: TemplateIssueDto;
}

function TemplateIssueNote({ campaignId, issue }: Readonly<TemplateIssueNoteProps>) {
  const { slug } = useActiveOrganization();

  return (
    <Text className="text-fg-muted">
      {templateIssueLines(issue).join(" ")}{" "}
      <Link href={campaignHref(routes.organizationMessages(slug), campaignId)}>
        Open the template
      </Link>
    </Text>
  );
}

interface OpenInSequenceLinkProps {
  campaignId: string;
  leadId: string;
}

function OpenInSequenceLink({ campaignId, leadId }: Readonly<OpenInSequenceLinkProps>) {
  const { slug } = useActiveOrganization();

  return (
    <Button
      className="mt-4 flex w-fit"
      href={leadInSequenceHref(slug, campaignId, leadId)}
      size="sm"
      variant="link"
    >
      Open in sequence
    </Button>
  );
}

interface NoMessageProps {
  changeLead: ChangeLead;
  lead: LeadDetailsDto;
  onSent: () => void;
}

function NoMessage({ changeLead, lead, onSent }: Readonly<NoMessageProps>) {
  const { campaign, status, templateIssue } = lead;
  const note = noMessageNote(lead);

  return (
    <>
      {templateIssue === null ? null : (
        <TemplateIssueNote campaignId={campaign.id} issue={templateIssue} />
      )}
      {templateIssue !== null || note === null ? null : (
        <Text className="text-fg-muted">{note}</Text>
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

export function LeadMessages({
  answers,
  changeLead,
  lead,
  openLead,
  sender,
}: Readonly<LeadMessagesProps>) {
  const { messages, name, status } = lead;
  const [best] = messages;
  const hasTabs = messages.length > 1;
  const { keepFocus, ref } = useKeepFocus<HTMLElement>();
  const draft = shownDraft(lead, openLead.request);
  const conversation = { leadName: name, onDone: keepFocus, sender };

  const retry = () => {
    keepFocus();
    openLead.retry();
  };

  return (
    <LeadPanelSection className={cn(hasTabs ? "pt-2.5" : "pt-4")} focusRef={ref}>
      <Heading className="sr-only" level={3}>
        {best === undefined || hasTabs ? "Message" : messageChannelLabels[best.channel]}
      </Heading>
      {best === undefined && draft === null ? (
        <NoMessage changeLead={changeLead} lead={lead} onSent={keepFocus} />
      ) : null}
      <MessageTabs
        messages={messages}
        preferredChannel={preferredChannel(sender.facts.conversation)}
      >
        {(message) => (
          <>
            <LeadMessage
              changeLead={changeLead}
              leadName={name}
              message={message}
              noRecipientNote={noRecipientNote(lead)}
              onMarked={keepFocus}
              sender={sender}
              status={status}
            />
            {message.channel === "reply" ? null : (
              <LeadConversation
                {...conversation}
                answer={answers[message.channel]}
                channel={message.channel}
              />
            )}
          </>
        )}
      </MessageTabs>
      {ANSWERED_HERE.filter((channel) => !messages.some((one) => one.channel === channel)).map(
        (channel) => (
          <LeadConversation
            {...conversation}
            answer={answers[channel]}
            channel={channel}
            key={channel}
          />
        ),
      )}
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
      {lead.sequence == null ? null : (
        <OpenInSequenceLink campaignId={lead.sequence.campaignId} leadId={lead.id} />
      )}
      {status === "contacted" && !messages.some(({ sent }) => sent) && offersUndo(sender.facts) ? (
        <UndoSentRow changeLead={changeLead} onUndone={keepFocus} />
      ) : null}
    </LeadPanelSection>
  );
}
