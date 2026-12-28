"use client";

import { launchStage } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { reopenBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { BetaTag } from "../beta/BetaTag";

interface SidebarBetaRowProps {
  organizationId: string;
}

export function SidebarBetaRow({ organizationId }: Readonly<SidebarBetaRowProps>) {
  const { data: usage } = useLeadUsage(organizationId);

  if (launchStage !== "beta") {
    return null;
  }

  return (
    <Button
      aria-haspopup="dialog"
      className="mt-1 w-full justify-start pr-1.5 pl-2.5"
      color="neutral"
      onClick={reopenBetaPopup}
      variant="plain"
    >
      <BetaTag />
      {usage === undefined || usage.limit === null ? null : (
        <span className="font-normal text-sidebar-muted tabular-nums">
          {usage.found} of {usage.limit} leads
        </span>
      )}
    </Button>
  );
}
