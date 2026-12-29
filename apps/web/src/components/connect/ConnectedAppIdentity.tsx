import { Squares2X2Icon } from "@heroicons/react/24/outline";
import { cn, Text } from "@huglead/ui";
import type { ConnectedApp } from "../../hooks/useConnectedApps";
import { HumanDate } from "../HumanDate";

interface ConnectedAppIdentityProps {
  app: ConnectedApp;
}

export function ConnectedAppIdentity({ app }: Readonly<ConnectedAppIdentityProps>) {
  return (
    <>
      <span
        className={cn(
          "flex size-9.5 shrink-0 items-center justify-center rounded-note inset-ring",
          "inset-ring-border",
        )}
      >
        <Squares2X2Icon aria-hidden="true" className="size-4.75 text-fg-soft" />
      </span>

      <div className="min-w-0 flex-1">
        <Text className="text-row/5 font-medium wrap-anywhere">
          <bdi>{app.name}</bdi>
        </Text>
        <Text className="text-label/5 text-fg-muted">
          Connected <HumanDate format="calendar" value={app.connectedAt} />
        </Text>
      </div>
    </>
  );
}
