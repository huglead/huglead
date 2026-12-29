"use client";

import { toast } from "sonner";
import { useAfterDone } from "../../hooks/useAfterDone";
import type { ConnectedApp } from "../../hooks/useConnectedApps";
import { useDisconnectApp } from "../../hooks/useDisconnectApp";
import { getErrorMessage } from "../../lib/api-response";
import { failedLabel } from "../../lib/async-labels";
import { ConfirmDialog } from "../organizations/members/ConfirmDialog";
import { ConnectedAppIdentity } from "./ConnectedAppIdentity";

interface DisconnectAppDialogProps {
  app: ConnectedApp;
  onClose: () => void;
  onDisconnected: () => void;
}

export function DisconnectAppDialog({
  app,
  onClose,
  onDisconnected,
}: Readonly<DisconnectAppDialogProps>) {
  const disconnect = useDisconnectApp();
  const { afterDone } = useAfterDone(onClose);

  const handleClose = () => {
    if (!disconnect.isPending) {
      onClose();
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnect.mutateAsync(app.id);
      onDisconnected();
      afterDone(`Disconnected ${app.name}`);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to disconnect the app"));
    }
  };

  return (
    <ConfirmDialog
      confirmLabel="Disconnect"
      description={
        <>
          <bdi className="font-medium wrap-anywhere text-fg">{app.name}</bdi> loses access to
          Huglead right away. You can connect it again later.
        </>
      }
      doneLabel="Disconnected"
      failedLabel={failedLabel("disconnect")}
      onClose={handleClose}
      onConfirm={() => void handleDisconnect()}
      pendingLabel="Disconnecting…"
      status={disconnect.status}
      title="Disconnect this app"
    >
      <div className="flex items-center gap-3 rounded-control-lg bg-bg-elevated p-3">
        <ConnectedAppIdentity app={app} />
      </div>
    </ConfirmDialog>
  );
}
