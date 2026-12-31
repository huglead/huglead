"use client";

import { Button, cn } from "@huglead/ui";
import { useConnectContentAccount } from "../../hooks/useConnectContentAccount";
import { useSetContentOn } from "../../hooks/useSetContentOn";
import {
  type ActiveContent,
  CONTENT_NETWORK_NAMES,
  signedOutNetwork,
} from "../../lib/content-accounts";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { Note } from "../Note";

const NOTE_CLASS = cn("mb-3.5 max-w-400 max-sm:flex-wrap");

interface OffNoteProps {
  hasTurnOn: boolean;
}

interface ContentNoteProps extends OffNoteProps {
  content: ActiveContent;
  onConnect: () => void;
}

interface NoteButtonProps {
  isStarting?: boolean;
  label: string;
  onClick: () => void;
}

function NoteButton({ isStarting = false, label, onClick }: Readonly<NoteButtonProps>) {
  return (
    <Button
      className="shrink-0"
      color="neutral"
      onClick={onClick}
      size="sm"
      status={isStarting ? "pending" : "idle"}
      variant="outline"
    >
      {label}
    </Button>
  );
}

export function OffNote({ hasTurnOn }: Readonly<OffNoteProps>) {
  const { id: organizationId } = useActiveOrganization();
  const setIsOn = useSetContentOn(organizationId);

  return (
    <Note
      action={hasTurnOn ? <NoteButton label="Turn on" onClick={() => setIsOn(true)} /> : undefined}
      className={NOTE_CLASS}
      tone="warning"
    >
      Social posts are off. No news comes in, and scheduled posts wait.
    </Note>
  );
}

export function ContentNote({ content, hasTurnOn, onConnect }: Readonly<ContentNoteProps>) {
  const { id: organizationId } = useActiveOrganization();
  const { connect, leavingFor } = useConnectContentAccount(organizationId);
  const { accounts, connecting, isOn } = content;
  const signedOut = signedOutNetwork(accounts);

  if (!isOn) {
    return <OffNote hasTurnOn={hasTurnOn} />;
  }

  if (accounts.length === 0) {
    return (
      <Note
        action={<NoteButton label="Connect an account" onClick={onConnect} />}
        className={NOTE_CLASS}
        tone="warning"
      >
        No account is connected. Scheduled posts wait until you connect one.
      </Note>
    );
  }

  return signedOut === null ? null : (
    <Note
      action={
        connecting === "available" ? (
          <NoteButton
            isStarting={leavingFor !== null}
            label="Reconnect"
            onClick={() => connect(signedOut)}
          />
        ) : undefined
      }
      className={NOTE_CLASS}
      tone="warning"
    >
      {CONTENT_NETWORK_NAMES[signedOut]} needs you to sign in again. Posts can't go there until you
      do.
    </Note>
  );
}
