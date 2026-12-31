"use client";

import type { SendingAccountDto } from "@huglead/shared/dtos";
import { Button, Presence, type ButtonProps } from "@huglead/ui";
import { useState } from "react";
import { useConnectSending } from "../../../hooks/useConnectSending";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import { ConnectAccountDialog } from "../sending/ConnectAccountDialog";

interface SignInButtonProps
  extends
    CampaignOfSequence,
    Pick<ButtonProps, "color" | "variant">,
    Pick<SendingAccountDto, "kind"> {
  children: string;
  state: SendingAccountDto["state"] | undefined;
}

export function SignInButton({
  campaignId,
  children,
  color,
  kind,
  organizationId,
  state,
  variant,
}: Readonly<SignInButtonProps>) {
  const { connect, leavingFor } = useConnectSending(organizationId, campaignId);
  const [isAsking, setIsAsking] = useState(false);
  const isLeaving = leavingFor !== null;
  const isSigningIn = state === "connecting" || (isLeaving && !isAsking);

  const signIn = () => {
    if (state === "not_connected") {
      setIsAsking(true);
    } else {
      connect(kind);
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
            onConnect={() => connect(kind)}
          />
        ) : null}
      </Presence>
    </>
  );
}
