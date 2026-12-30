import { LinkSlashIcon } from "@heroicons/react/24/outline";
import type { ContentAccountDto } from "@huglead/shared/dtos";
import { Button, cn, OptionsMenu, Text } from "@huglead/ui";
import { useEffect, useRef } from "react";
import { CONTENT_NETWORK_NAMES, type ContentPlace } from "../../lib/content-accounts";
import { StatusDot, type StatusDisplay } from "../StatusDot";
import { ContentNetworkLogo } from "./ContentNetworkLogo";

function statusOf({ name, status }: ContentAccountDto): StatusDisplay {
  return status === "signed_out"
    ? { label: "Signed out", tone: "warning" }
    : { label: name ?? "Connected", tone: "success" };
}

interface ContentAccountRowProps {
  isLeaving: boolean;
  isLeavingElsewhere: boolean;
  mayConnect: boolean;
  onConnect: () => void;
  onDisconnect: (account: ContentAccountDto) => void;
  place: ContentPlace;
}

export function ContentAccountRow({
  isLeaving,
  isLeavingElsewhere,
  mayConnect,
  onConnect,
  onDisconnect,
  place: { account, network },
}: Readonly<ContentAccountRowProps>) {
  const hasAccount = account !== null;
  const connectRef = useRef<HTMLButtonElement>(null);
  const hadAccountRef = useRef(hasAccount);
  const label = CONTENT_NETWORK_NAMES[network];
  const action = account === null ? "Connect" : "Reconnect";
  const isConnected = account?.status === "active";

  useEffect(() => {
    if (hadAccountRef.current && !hasAccount && document.activeElement === document.body) {
      connectRef.current?.focus({ preventScroll: true });
    }

    hadAccountRef.current = hasAccount;
  }, [hasAccount]);

  return (
    <li className="flex items-center gap-3 sm:gap-3.25">
      <span
        className={cn(
          "flex size-9.5 shrink-0 items-center justify-center rounded-note text-logo-mono",
          "inset-ring inset-ring-border",
        )}
      >
        <ContentNetworkLogo
          className={cn(network === "x" ? "size-4.25" : "size-4.75")}
          network={network}
        />
      </span>

      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
        <Text className="mr-auto text-row/5 font-medium">{label}</Text>
        {account === null ? null : <StatusDot display={statusOf(account)} />}
      </div>

      {mayConnect && !isConnected ? (
        <Button
          aria-label={`${action} ${label}`}
          className="shrink-0"
          color="neutral"
          disabled={isLeavingElsewhere}
          onClick={onConnect}
          ref={connectRef}
          size="sm"
          status={isLeaving ? "pending" : "idle"}
          variant="outline"
        >
          {action}
        </Button>
      ) : null}

      {account === null ? null : (
        <OptionsMenu
          aria-label={`${label} options`}
          options={[
            {
              icon: <LinkSlashIcon />,
              isDanger: true,
              label: "Disconnect",
              onPick: () => onDisconnect(account),
            },
          ]}
        />
      )}
    </li>
  );
}
