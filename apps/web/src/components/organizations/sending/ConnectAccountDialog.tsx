"use client";

import type { SendingAccountKind } from "@huglead/shared/dtos";
import { Checkbox, Modal, Text } from "@huglead/ui";
import { useId, useState, type ReactNode } from "react";
import { DIALOG_WIDTH } from "../../dialog-width";
import { DialogActions, DialogBody, DialogHeader } from "../../DialogLayout";
import { Note } from "../../Note";

interface Warning {
  consent: string | null;
  facts: ReactNode;
  risk: ReactNode;
  title: string;
}

const UNIPILE = <strong className="font-medium text-fg">Unipile</strong>;

const WARNINGS: Readonly<Record<SendingAccountKind, Warning>> = {
  email: {
    consent: null,
    facts: (
      <Text className="text-fg-soft">
        {UNIPILE} can read and send email in this mailbox. Huglead keeps only what belongs to your
        leads.
      </Text>
    ),
    risk: (
      <>
        Google may <strong className="font-semibold">block or suspend</strong> mailboxes used for
        cold email.
      </>
    ),
    title: "Before you connect email",
  },
  linkedin: {
    consent: "I understand I could lose my account.",
    facts: (
      <>
        <Text className="text-fg-soft">
          A company called {UNIPILE} keeps your login session and can read your messages.
        </Text>
        <Text className="text-fg-soft">
          Huglead never sees your password and keeps only what belongs to your leads.
        </Text>
      </>
    ),
    risk: (
      <>
        <strong className="font-semibold">LinkedIn doesn&apos;t allow this.</strong> It may ban your
        account.
      </>
    ),
    title: "Before you connect LinkedIn",
  },
};

interface ConnectAccountDialogProps {
  isLeaving: boolean;
  kind: SendingAccountKind;
  onClose: () => void;
  onConnect: () => void;
}

export function ConnectAccountDialog({
  isLeaving,
  kind,
  onClose,
  onConnect,
}: Readonly<ConnectAccountDialogProps>) {
  const titleId = useId();
  const [hasConsented, setHasConsented] = useState(false);
  const { consent, facts, risk, title } = WARNINGS[kind];

  const close = () => {
    if (!isLeaving) {
      onClose();
    }
  };

  return (
    <Modal labelledBy={titleId} onClose={close} width={DIALOG_WIDTH}>
      <DialogHeader closeDisabled={isLeaving} onClose={close} title={title} titleId={titleId} />

      <DialogBody>
        <Note tone="warning">{risk}</Note>
        <div className="flex flex-col gap-1.5">{facts}</div>
        {consent === null ? null : (
          <label className="flex cursor-pointer items-center gap-2.75">
            <Checkbox checked={hasConsented} onCheckedChange={setHasConsented} />
            <Text as="span">{consent}</Text>
          </label>
        )}
      </DialogBody>

      <DialogActions
        cancelDisabled={isLeaving}
        disabled={consent !== null && !hasConsented}
        onCancel={close}
        onConfirm={onConnect}
        status={isLeaving ? "pending" : "idle"}
      >
        Go to Unipile
      </DialogActions>
    </Modal>
  );
}
