"use client";

import { launchStage } from "@huglead/shared/constants";
import { Button, cn } from "@huglead/ui";
import { reopenBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { betaPopupStateOf } from "../../lib/beta-popup-state";
import { leadCountLabel } from "../../lib/lead-limit";
import { BetaTag } from "../beta/BetaTag";

interface SidebarBetaRowProps {
  organizationId: string;
}

const ROW_CLASS = cn("mt-1 w-full justify-start pr-1.5 pl-2.5");

export function SidebarBetaRow({ organizationId }: Readonly<SidebarBetaRowProps>) {
  const { data: usage } = useLeadUsage(organizationId);

  if (launchStage !== "beta") {
    return null;
  }

  const content = (
    <>
      <BetaTag />
      {usage === undefined || usage.limit === null ? null : (
        <span className="text-sm/5 font-normal text-sidebar-muted tabular-nums">
          {leadCountLabel(usage.found, usage.limit)}
        </span>
      )}
    </>
  );

  return betaPopupStateOf(usage) === null ? (
    <div className={cn(ROW_CLASS, "flex h-9 shrink-0 items-center gap-1.75")}>{content}</div>
  ) : (
    <Button
      aria-haspopup="dialog"
      className={ROW_CLASS}
      color="neutral"
      onClick={reopenBetaPopup}
      variant="plain"
    >
      {content}
    </Button>
  );
}
