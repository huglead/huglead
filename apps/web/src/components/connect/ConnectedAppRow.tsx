import { Button } from "@huglead/ui";
import type { ConnectedApp } from "../../hooks/useConnectedApps";
import { ConnectedAppIdentity } from "./ConnectedAppIdentity";

interface ConnectedAppRowProps {
  app: ConnectedApp;
  onDisconnect: (app: ConnectedApp) => void;
}

export function ConnectedAppRow({ app, onDisconnect }: Readonly<ConnectedAppRowProps>) {
  return (
    <li className="flex items-center gap-3 sm:gap-3.25">
      <ConnectedAppIdentity app={app} />
      <Button
        aria-label={`Disconnect ${app.name}`}
        className="shrink-0"
        color="neutral"
        onClick={() => onDisconnect(app)}
        size="sm"
        variant="outline"
      >
        Disconnect
      </Button>
    </li>
  );
}
