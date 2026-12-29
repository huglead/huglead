"use client";

import { Presence } from "@huglead/ui";
import { useEffect, useRef, useState } from "react";
import { useConnectedApps, type ConnectedApp } from "../../hooks/useConnectedApps";
import { AccountSection } from "../account/AccountSection";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { ConnectedAppRow } from "./ConnectedAppRow";
import { ConnectedAppsEmptyState } from "./ConnectedAppsEmptyState";
import { ConnectedAppsSkeleton } from "./ConnectedAppsSkeleton";
import { DisconnectAppDialog } from "./DisconnectAppDialog";

const TITLE = "Connected apps";

export function ConnectedAppsSection() {
  const { data: apps, isPending, refetch } = useConnectedApps();
  const [disconnecting, setDisconnecting] = useState<ConnectedApp | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rowRemovedRef = useRef(false);

  useEffect(() => {
    if (disconnecting === null && rowRemovedRef.current) {
      rowRemovedRef.current = false;
      (listRef.current ?? sectionRef.current)?.focus({ preventScroll: true });
    }
  }, [disconnecting]);

  return (
    <>
      <AccountSection
        description="They use Huglead as you, in all your organizations."
        ref={sectionRef}
        title={TITLE}
      >
        {isPending ? <ConnectedAppsSkeleton /> : null}

        {!isPending && apps === undefined ? (
          <LoadErrorRetry
            message="We couldn't load your connected apps."
            onRetry={() => void refetch()}
          />
        ) : null}

        {apps?.length === 0 ? <ConnectedAppsEmptyState /> : null}

        {apps !== undefined && apps.length > 0 ? (
          <ul
            aria-label={TITLE}
            className="flex flex-col gap-4 outline-none"
            ref={listRef}
            tabIndex={-1}
          >
            {apps.map((app) => (
              <ConnectedAppRow app={app} key={app.id} onDisconnect={setDisconnecting} />
            ))}
          </ul>
        ) : null}
      </AccountSection>

      <Presence>
        {disconnecting === null ? null : (
          <DisconnectAppDialog
            app={disconnecting}
            onClose={() => setDisconnecting(null)}
            onDisconnected={() => {
              rowRemovedRef.current = true;
            }}
          />
        )}
      </Presence>
    </>
  );
}
