"use client";

import { launchStage } from "@huglead/shared/constants";
import { ActionHint, Button, cn } from "@huglead/ui";
import { reopenBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { betaPopupStateOf } from "../../lib/beta-popup-state";
import { leadCountLabel, PEOPLE_CHECKED_HINT } from "../../lib/lead-limit";
import { BetaTag } from "../beta/BetaTag";

interface SidebarBetaRowProps {
  organizationId: string;
}

const ROW_CLASS = cn("w-full justify-start pr-1.5 pl-2.5");

export function SidebarBetaRow({ organizationId }: Readonly<SidebarBetaRowProps>) {
  const { data: usage } = useLeadUsage(organizationId);

  if (launchStage !== "beta") {
    return null;
  }

  const count =
    usage === undefined || usage.limit === null ? null : leadCountLabel(usage.found, usage.limit);
  const opensNothing = betaPopupStateOf(usage) === null;
  const content = (
    <>
      <BetaTag />
      {count === null ? null : (
        <span className="text-xs/5 font-normal tracking-tight whitespace-nowrap text-sidebar-muted tabular-nums">
          {count}
        </span>
      )}
    </>
  );

  return (
    <ActionHint
      className="mt-1 flex shrink-0 flex-col"
      focusable={opensNothing}
      hint={count === null ? null : PEOPLE_CHECKED_HINT}
    >
      {opensNothing ? (
        <div className={cn(ROW_CLASS, "flex h-9 items-center gap-1.75")}>{content}</div>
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
      )}
    </ActionHint>
  );
}
