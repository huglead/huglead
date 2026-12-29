"use client";

import type { SendingAccountKind } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { toast } from "sonner";
import { useDisconnectSending } from "../../../hooks/useDisconnectSending";
import { getErrorMessage } from "../../../lib/api-response";
import { failedLabel } from "../../../lib/async-labels";
import { SENDING_ERROR_MESSAGES, SENDING_FAILED } from "../../../lib/sending";
import { ConfirmDialog } from "../members/ConfirmDialog";

const TITLES: Readonly<Record<SendingAccountKind, string>> = {
  email: "Disconnect email?",
  linkedin: "Disconnect LinkedIn?",
};

interface DisconnectAccountDialogProps {
  connectionId: string;
  kind: SendingAccountKind;
  onClose: () => void;
  organizationId: string;
}

export function DisconnectAccountDialog({
  connectionId,
  kind,
  onClose,
  organizationId,
}: Readonly<DisconnectAccountDialogProps>) {
  const { mutate: disconnect, status } = useDisconnectSending(organizationId);

  const close = () => {
    if (status !== "pending") {
      onClose();
    }
  };

  const handleDisconnect = () => {
    disconnect(connectionId, {
      onError: (err) => {
        toast.error(getErrorMessage(err, SENDING_FAILED, SENDING_ERROR_MESSAGES));
      },
      onSuccess: onClose,
    });
  };

  return (
    <ConfirmDialog
      confirmLabel="Disconnect"
      description="Huglead can't send or show new answers from this account."
      doneLabel="Disconnected"
      failedLabel={failedLabel("disconnect")}
      onClose={close}
      onConfirm={handleDisconnect}
      pendingLabel="Disconnecting…"
      status={status}
      title={TITLES[kind]}
    >
      {kind === "linkedin" ? (
        <Text className="text-fg-soft">
          To be sure, also end the session in LinkedIn under Active sessions.
        </Text>
      ) : null}
    </ConfirmDialog>
  );
}
