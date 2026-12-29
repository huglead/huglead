"use client";

import type { SendingAccountDto, SendingAccountKind } from "@huglead/shared/dtos";
import { Presence, Text } from "@huglead/ui";
import { notFound } from "next/navigation";
import { useState } from "react";
import { useConnectSending } from "../../../hooks/useConnectSending";
import { useSending } from "../../../hooks/useSending";
import { useSendingReturn } from "../../../hooks/useSendingReturn";
import { mayUseSending } from "../../../lib/organization-pages";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../../account/AccountSection";
import { SectionPanel } from "../../account/SectionPanel";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { Note } from "../../Note";
import { AppPage } from "../../shell/AppPage";
import { ConnectAccountDialog } from "./ConnectAccountDialog";
import { DisconnectAccountDialog } from "./DisconnectAccountDialog";
import { SendingAccountRow } from "./SendingAccountRow";
import { SendingAccountsSkeleton } from "./SendingAccountsSkeleton";

interface SendingAccountListProps {
  accounts: readonly SendingAccountDto[];
  mayConnect: boolean;
  organizationId: string;
}

function SendingAccountList({
  accounts,
  mayConnect,
  organizationId,
}: Readonly<SendingAccountListProps>) {
  const { connect, leavingFor } = useConnectSending(organizationId);
  const [askedKind, setAskedKind] = useState<SendingAccountKind | null>(null);
  const [leftId, setLeftId] = useState<string | null>(null);
  const left = accounts.find(({ id }) => id !== null && id === leftId);

  return (
    <>
      <ul className="flex flex-col gap-4.5">
        {accounts.map((account) => (
          <SendingAccountRow
            account={account}
            isLeaving={leavingFor === account.kind}
            key={account.kind}
            mayConnect={mayConnect}
            onConnect={() => setAskedKind(account.kind)}
            onDisconnect={() => setLeftId(account.id)}
            onReconnect={() => connect(account.kind)}
          />
        ))}
      </ul>

      <Presence>
        {askedKind === null ? null : (
          <ConnectAccountDialog
            isLeaving={leavingFor === askedKind}
            kind={askedKind}
            onClose={() => setAskedKind(null)}
            onConnect={() => connect(askedKind)}
          />
        )}
      </Presence>

      <Presence>
        {left === undefined || leftId === null ? null : (
          <DisconnectAccountDialog
            connectionId={leftId}
            kind={left.kind}
            onClose={() => setLeftId(null)}
            organizationId={organizationId}
          />
        )}
      </Presence>
    </>
  );
}

export function SendingAccountsPage() {
  const organization = useActiveOrganization();
  const { id: organizationId } = organization;
  const { isConfirming, problem } = useSendingReturn(organizationId);
  const {
    data: sending,
    isError,
    refetch,
  } = useSending(organizationId, { enabled: !isConfirming, isWatched: true });

  if (sending === undefined || isConfirming) {
    return (
      <AppPage capped title="Settings">
        {isError ? (
          <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
        ) : (
          <SendingAccountsSkeleton />
        )}
      </AppPage>
    );
  }

  if (sending.status === "off") {
    notFound();
  }

  return (
    <AppPage capped title="Sending accounts">
      <SectionPanel>
        <AccountSection title="Send from Huglead">
          {problem === null ? null : (
            <Note role="alert" tone="danger">
              {problem}
            </Note>
          )}
          {sending.status === "on" ? (
            <SendingAccountList
              accounts={sending.accounts}
              mayConnect={mayUseSending(organization)}
              organizationId={organizationId}
            />
          ) : (
            <Text className="text-fg-soft">
              Sending isn&apos;t available yet. Huglead&apos;s Unipile key is missing.
            </Text>
          )}
        </AccountSection>
      </SectionPanel>
    </AppPage>
  );
}
