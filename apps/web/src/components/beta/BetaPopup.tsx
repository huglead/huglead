"use client";

import { launchStage } from "@huglead/shared/constants";
import { Presence } from "@huglead/ui";
import { useBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { betaPopupStateOf } from "../../lib/beta-popup-state";
import { BetaPopupDialog } from "./BetaPopupDialog";

interface BetaPopupProps {
  organizationId: string;
}

export function BetaPopup({ organizationId }: Readonly<BetaPopupProps>) {
  const { data: usage, isFetched } = useLeadUsage(organizationId);
  const state = isFetched ? betaPopupStateOf(usage) : null;
  const { close, isOpen, isReopened } = useBetaPopup(state);

  return (
    <Presence>
      {launchStage === "beta" && state !== null && isOpen ? (
        <BetaPopupDialog isReopened={isReopened} onClose={close} state={state} usage={usage} />
      ) : null}
    </Presence>
  );
}
