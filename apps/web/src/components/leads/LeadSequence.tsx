"use client";

import type { LeadDetailsDto, LeadSequenceDto } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { Button } from "@huglead/ui";
import type { LeadAnswers } from "../../hooks/useAnswerLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import type { LeadSender } from "../../hooks/useLeadSender";
import { leadInSequenceHref } from "../../lib/campaigns";
import { type AnswerChannel, isAnswered } from "../../lib/lead-conversation";
import { waitingText } from "../../lib/sequence-people";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { StepTile } from "../organizations/sequence/StepTile";
import { TurnTime } from "../organizations/sequence/TurnTime";
import { LeadConversation } from "./LeadConversation";
import { LeadPanelSection } from "./LeadPanelSection";

interface LeadSequenceProps {
  answers: LeadAnswers;
  lead: LeadDetailsDto;
  sender: LeadSender;
  sequence: LeadSequenceDto;
}

interface SequenceTurnProps {
  turn: NonNullable<LeadSequenceDto["turn"]>;
}

const CHANNELS: readonly AnswerChannel[] = ["email", "direct"];

function SequenceTurn({ turn }: Readonly<SequenceTurnProps>) {
  const { heldBy, isAsked, type } = turn;

  return (
    <>
      <StepTile type={type} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm/5 font-medium">{sequenceStepDefinitions[type].name}</p>
        <p className="text-dense/4.5 text-fg-muted">
          {isAsked && heldBy === null ? `${waitingText(type)}, ` : null}
          <TurnTime hold={heldBy} turn={turn} />
        </p>
      </div>
    </>
  );
}

/**
 * Where a lead is in the sequence that writes to them, in the place of a message to send. What went
 * out is in the sequence, so it only shows here around an answer.
 */
export function LeadSequence({
  answers,
  lead: { id, name },
  sender,
  sequence: { campaignId, turn },
}: Readonly<LeadSequenceProps>) {
  const { slug } = useActiveOrganization();
  const { keepFocus, ref } = useKeepFocus<HTMLElement>();

  return (
    <LeadPanelSection focusRef={ref} title="Sequence">
      <div className="flex items-center gap-3 rounded-note px-3 py-2.5 ring ring-border-strong">
        {turn === null ? <span className="flex-1" /> : <SequenceTurn turn={turn} />}
        <Button
          color="neutral"
          href={leadInSequenceHref(slug, campaignId, id)}
          size="sm"
          variant="outline"
        >
          Open in sequence
        </Button>
      </div>
      {CHANNELS.filter((channel) => isAnswered(sender.facts.conversation, channel)).map(
        (channel) => (
          <LeadConversation
            answer={answers[channel]}
            channel={channel}
            key={channel}
            leadName={name}
            onDone={keepFocus}
            sender={sender}
          />
        ),
      )}
    </LeadPanelSection>
  );
}
