"use client";

import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { launchStage, routes } from "@huglead/shared/constants";
import { Button, cn, Text } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { reopenBetaPopup } from "../../hooks/useBetaPopup";
import { useReachedLeadLimit } from "../../hooks/useLeadUsage";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";

interface AccessNoteLink {
  href: string;
}

interface AccessNoteButton {
  onClick: () => void;
}

type AccessNoteProps = (AccessNoteButton | AccessNoteLink) & {
  action: string;
  message: string;
};

export function OrganizationAccessBanner() {
  const { accessState, id, onboardingRequired, slug, viewerRole } = useActiveOrganization();
  const pathname = usePathname();
  const leadLimit = useReachedLeadLimit(id);
  const billingHref = routes.organizationBilling(slug);

  if (leadLimit !== null) {
    return (
      <AccessNote
        action="What now?"
        message={`The beta's ${String(leadLimit)} leads are used up, so Huglead has stopped looking for new ones.`}
        onClick={reopenBetaPopup}
      />
    );
  }

  if (onboardingRequired) {
    return pathname === routes.organizationHome(slug) ? null : (
      <AccessNote
        action="Finish setup"
        href={routes.onboardingOrganization(id)}
        message="Huglead starts finding leads once this organization is set up."
      />
    );
  }

  const canRenew = launchStage === "paid" && accessState === "restricted" && viewerRole === "owner";

  return canRenew && pathname !== billingHref ? (
    <AccessNote
      action="Go to billing"
      href={billingHref}
      message="Access is limited until your subscription is active again."
    />
  ) : null;
}

function AccessNote({ action, message, ...target }: Readonly<AccessNoteProps>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2.75 gap-y-2.5 rounded-note bg-warning-note",
        "py-2.5 pr-3 pl-3.5",
      )}
    >
      <ExclamationTriangleIcon className="size-4.75 shrink-0 text-warning-ink" />
      <Text className="min-w-0 flex-1 text-warning-ink">{message}</Text>
      <Button className="shrink-0 max-sm:w-full" color="primary" size="sm" {...target}>
        {action}
      </Button>
    </div>
  );
}
