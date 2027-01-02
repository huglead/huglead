"use client";

import type { CampaignDto, SequenceDto } from "@huglead/shared/dtos";
import { channelsOf } from "@huglead/shared/sequence";
import { Presence } from "@huglead/ui";
import type { RefObject } from "react";
import { useFreshPeople } from "../../../hooks/useFreshPeople";
import { useLeadInSequence } from "../../../hooks/useLeadInSequence";
import { useSending } from "../../../hooks/useSending";
import { useSessionUser } from "../../../hooks/useSessionUser";
import { useShownPeople } from "../../../hooks/useShownPeople";
import { isMissing } from "../../../lib/api-response";
import { peopleButton } from "../../../lib/sequence-focus";
import { placeKey, placeOfLead } from "../../../lib/sequence-people";
import { stillHeld } from "../../../lib/sequence-start";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LeadInSequencePanel } from "./LeadInSequencePanel";
import { PeoplePanel } from "./PeoplePanel";
import { RunActions } from "./RunActions";
import { RunningCanvas } from "./RunningCanvas";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceNotes } from "./SequenceNotes";
import { StartDialog } from "./StartDialog";

interface StartedSequenceProps {
  campaign: CampaignDto;
  canManage: boolean;
  countedAt: number;
  isStartingAgain: boolean;
  onRecount: () => void;
  onStartAgain: (isStartingAgain: boolean) => void;
  organizationId: string;
  pressedRef: RefObject<boolean>;
  sequence: SequenceDto;
}

export function StartedSequence({
  campaign,
  canManage,
  countedAt,
  isStartingAgain,
  onRecount,
  onStartAgain,
  organizationId,
  pressedRef,
  sequence,
}: Readonly<StartedSequenceProps>) {
  const { id: campaignId } = campaign;
  const { slug } = useActiveOrganization();
  const user = useSessionUser();
  const { newLeads, people, sender, status, steps, version } = sequence;
  const isOwn = sender !== null && sender.id === user?.id;
  const canSignIn = canManage && isOwn;
  const { data: sending } = useSending(organizationId, {
    enabled: canSignIn && sequence.signedOut.length + sequence.unavailable.length > 0,
    isWatched: true,
  });
  const held = canSignIn ? stillHeld(sequence, sending) : sequence;
  const heldChannels = [...held.signedOut, ...held.unavailable];
  const isPaused = status === "paused";
  const shown = useShownPeople(slug, campaignId);
  const { place } = shown;
  const found = useLeadInSequence({ campaignId, leadId: shown.leadId, organizationId });
  const leadId = isMissing(found.error) ? null : shown.leadId;
  const lead = leadId === null ? null : (found.data ?? null);
  const shownSequence = { ...sequence, ...held };

  useFreshPeople({ campaignId, organizationId }, countedAt);

  const close = () => {
    const left = lead === null ? place : placeOfLead(lead);
    const hasFocus = document.activeElement?.closest("aside") != null;
    shown.close();

    if (hasFocus && left !== null) {
      peopleButton(placeKey(left))?.focus({ preventScroll: true });
    }
  };

  return (
    <SequenceFrame
      actions={
        canManage ? (
          <RunActions
            campaignId={campaignId}
            isOwn={isOwn}
            onEdit={close}
            onStartAgain={() => onStartAgain(true)}
            organizationId={organizationId}
            pressedRef={pressedRef}
            status={status}
          />
        ) : null
      }
      campaign={campaign}
      held={held}
      notes={
        isPaused || heldChannels.length > 0 ? (
          <SequenceNotes
            campaignId={campaignId}
            canSignIn={canSignIn}
            held={held}
            isOwn={isOwn}
            organizationId={organizationId}
            sender={sender}
            sending={sending}
            status={status}
          />
        ) : null
      }
      status={status}
    >
      <RunningCanvas
        campaignId={campaignId}
        heldOn={isPaused ? channelsOf(steps) : heldChannels}
        isLeadOpen={leadId !== null}
        lead={lead}
        onPress={close}
        onShow={(next) => {
          shown.show(next);
          onRecount();
        }}
        panel={
          leadId === null ? (
            place === null ? null : (
              <PeoplePanel
                leftLeadId={shown.leftLeadId}
                list={{ campaignId, organizationId, place }}
                onClose={close}
                onOpen={shown.openLead}
                sequence={shownSequence}
              />
            )
          ) : (
            <LeadInSequencePanel
              isError={found.isError}
              key={leadId}
              lead={lead}
              leadOfSequence={{ campaignId, leadId, organizationId }}
              onBack={shown.back}
              onClose={close}
              onRetry={() => void found.refetch()}
              sequence={shownSequence}
            />
          )
        }
        people={people}
        place={place}
        steps={steps}
      />
      <Presence>
        {canManage && isStartingAgain ? (
          <StartDialog
            campaignId={campaignId}
            desk={null}
            newLeads={newLeads}
            onClose={() => onStartAgain(false)}
            organizationId={organizationId}
            steps={steps}
            version={version}
          />
        ) : null}
      </Presence>
    </SequenceFrame>
  );
}
