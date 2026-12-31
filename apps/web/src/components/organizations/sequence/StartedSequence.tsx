"use client";

import type { CampaignDto, SequenceDto } from "@huglead/shared/dtos";
import { channelsOf } from "@huglead/shared/sequence";
import { useSending } from "../../../hooks/useSending";
import { useSessionUser } from "../../../hooks/useSessionUser";
import { stillHeld } from "../../../lib/sequence-start";
import { RunActions } from "./RunActions";
import { SequenceCanvas } from "./SequenceCanvas";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceNotes } from "./SequenceNotes";

interface StartedSequenceProps {
  campaign: CampaignDto;
  canManage: boolean;
  organizationId: string;
  sequence: SequenceDto;
}

export function StartedSequence({
  campaign,
  canManage,
  organizationId,
  sequence,
}: Readonly<StartedSequenceProps>) {
  const user = useSessionUser();
  const { people, sender, status, steps } = sequence;
  const isOwn = sender !== null && sender.id === user?.id;
  const canSignIn = canManage && isOwn;
  const { data: sending } = useSending(organizationId, {
    enabled: canSignIn && sequence.signedOut.length + sequence.unavailable.length > 0,
    isWatched: true,
  });
  const held = canSignIn ? stillHeld(sequence, sending) : sequence;
  const heldChannels = [...held.signedOut, ...held.unavailable];
  const isPaused = status === "paused";

  return (
    <SequenceFrame
      actions={
        canManage ? (
          <RunActions campaignId={campaign.id} organizationId={organizationId} status={status} />
        ) : null
      }
      campaign={campaign}
      held={held}
      notes={
        isPaused || heldChannels.length > 0 ? (
          <SequenceNotes
            campaignId={campaign.id}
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
      <SequenceCanvas
        campaignId={campaign.id}
        heldOn={isPaused ? channelsOf(steps) : heldChannels}
        people={people}
        steps={steps}
      />
    </SequenceFrame>
  );
}
