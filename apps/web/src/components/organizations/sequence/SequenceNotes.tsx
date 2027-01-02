"use client";

import { ExclamationTriangleIcon, PauseCircleIcon } from "@heroicons/react/24/outline";
import type { SendingDto, SequenceDto } from "@huglead/shared/dtos";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import { signedOutText, unavailableText } from "../../../lib/sequence-start";
import type { HeldChannels } from "../../../lib/sequences";
import { SequenceNote } from "./SequenceNote";
import { SignInButton } from "./SignInButton";

interface SequenceNotesProps extends CampaignOfSequence, Pick<SequenceDto, "sender" | "status"> {
  canSignIn: boolean;
  held: HeldChannels;
  isOwn: boolean;
  sending: SendingDto | undefined;
}

export function SequenceNotes({
  canSignIn,
  held: { signedOut, unavailable },
  isOwn,
  sender,
  sending,
  status,
  ...campaign
}: Readonly<SequenceNotesProps>) {
  const accounts = sending?.status === "on" ? sending.accounts : [];

  return (
    <>
      {status === "paused" ? (
        <SequenceNote icon={PauseCircleIcon} tone="warning">
          Paused.
        </SequenceNote>
      ) : null}
      {signedOut.map((channel) => (
        <SequenceNote
          action={
            canSignIn ? (
              <SignInButton
                {...campaign}
                isStarting={false}
                kind={channel}
                state={accounts.find(({ kind }) => kind === channel)?.state}
              >
                Sign in again
              </SignInButton>
            ) : null
          }
          icon={ExclamationTriangleIcon}
          key={channel}
          tone="danger"
        >
          {signedOutText(channel, isOwn ? null : (sender?.name ?? null))}
        </SequenceNote>
      ))}
      {unavailable.map((channel) => (
        <SequenceNote icon={ExclamationTriangleIcon} key={channel} tone="danger">
          {unavailableText(channel)}
        </SequenceNote>
      ))}
    </>
  );
}
