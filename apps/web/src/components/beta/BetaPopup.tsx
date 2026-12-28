"use client";

import { launchStage } from "@huglead/shared/constants";
import { Presence } from "@huglead/ui";
import { useBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { reachedLeadLimit } from "../../lib/lead-limit";
import { BetaPopupDialog } from "./BetaPopupDialog";

interface BetaPopupProps {
  organizationId: string;
}

export function BetaPopup({ organizationId }: Readonly<BetaPopupProps>) {
  const { data: usage, isPending } = useLeadUsage(organizationId);
  const state = reachedLeadLimit(usage) === null ? "welcome" : "end";
  const { close, isOpen, isReopened } = useBetaPopup(state, !isPending);

  return (
    <Presence>
      {launchStage === "beta" && isOpen ? (
        <BetaPopupDialog isReopened={isReopened} onClose={close} state={state} usage={usage} />
      ) : null}
    </Presence>
  );
}
