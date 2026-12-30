"use client";

import type { ContentVersionDto } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { useConnectContentAccount } from "../../hooks/useConnectContentAccount";
import { type ActiveContent, isSignedOut } from "../../lib/content-accounts";
import { sendingFailure } from "../../lib/content-sending";
import { finishSaves } from "../../lib/unsaved-changes";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { Note } from "../Note";

interface SendingNoteProps {
  content: ActiveContent;
  version: ContentVersionDto;
}

export function SendingNote({ content, version }: Readonly<SendingNoteProps>) {
  const { id: organizationId } = useActiveOrganization();
  const { connect, leavingFor } = useConnectContentAccount(organizationId);
  const { failure, failureDetail, network } = version;
  const needsAccount = isSignedOut(content.accounts, network);
  const mayReconnect =
    failure === "signed_out" && needsAccount && content.connecting === "available";

  return (
    <Note
      action={
        mayReconnect ? (
          <Button
            className="shrink-0"
            color="neutral"
            onClick={() => void finishSaves().then(() => connect(network))}
            size="sm"
            status={leavingFor === null ? "idle" : "pending"}
            variant="outline"
          >
            Reconnect
          </Button>
        ) : undefined
      }
      className="mb-3.5 shrink-0 max-sm:flex-wrap"
      tone="danger"
    >
      {sendingFailure(version, needsAccount)}
      {failureDetail === null ? null : (
        <span className="mt-1 block text-dense/4.5">{failureDetail}</span>
      )}
    </Note>
  );
}
