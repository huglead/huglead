"use client";

import type { SendingAccountDto } from "@huglead/shared/dtos";
import { Button, Presence, type ButtonProps } from "@huglead/ui";
import { useState } from "react";
import { useConnectSending } from "../../../hooks/useConnectSending";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import { noteLogin } from "../../../lib/start-login";
import { ConnectAccountDialog } from "../sending/ConnectAccountDialog";

interface SignInButtonProps
  extends
    CampaignOfSequence,
    Pick<ButtonProps, "color" | "variant">,
    Pick<SendingAccountDto, "kind"> {
  children: string;
  isStarting: boolean;
  state: SendingAccountDto["state"] | undefined;
}

export function SignInButton({
  campaignId,
  children,
  color,
  isStarting,
  kind,
  organizationId,
  state,
  variant,
}: Readonly<SignInButtonProps>) {
  const { connect, leavingFor } = useConnectSending(organizationId, campaignId);
  const [isAsking, setIsAsking] = useState(false);
  const isLeaving = leavingFor !== null;
  const isSigningIn = state === "connecting" || (isLeaving && !isAsking);

  const leave = () => {
    noteLogin(campaignId, isStarting);
    connect(kind);
  };

  const signIn = () => {
    if (state === "not_connected") {
      setIsAsking(true);
    } else {
      leave();
    }
  };

  return (
    <>
      <Button
        color={color}
        disabled={isSigningIn || state === undefined}
        onClick={signIn}
        size="sm"
        variant={variant}
      >
        {isSigningIn ? "Signing in\u2026" : children}
      </Button>
      <Presence>
        {isAsking ? (
          <ConnectAccountDialog
            isLeaving={isLeaving}
            kind={kind}
            onClose={() => setIsAsking(false)}
            onConnect={leave}
          />
        ) : null}
      </Presence>
    </>
  );
}
