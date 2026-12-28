"use client";

import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { launchStage, routes } from "@huglead/shared/constants";
import { Button, cn, Text } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { reopenBetaPopup } from "../../hooks/useBetaPopup";
import { useLeadUsage } from "../../hooks/useLeadUsage";
import { leadLimitCopy, reachedLeadLimit } from "../../lib/lead-limit";
import { licenseEmailHref } from "../../lib/license-email";
import { refusedLicenseNoteOf } from "../../lib/license-note";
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
  const { data: usage } = useLeadUsage(id);
  const leadLimit = reachedLeadLimit(usage);
  const licenseNote = refusedLicenseNoteOf(usage);
  const billingHref = routes.organizationBilling(slug);

  if (leadLimit !== null) {
    return (
      <AccessNote
        action="What now?"
        message={leadLimitCopy(leadLimit).note}
        onClick={reopenBetaPopup}
      />
    );
  }

  if (onboardingRequired && pathname !== routes.organizationHome(slug)) {
    return (
      <AccessNote
        action="Finish setup"
        href={routes.onboardingOrganization(id)}
        message="Huglead starts finding leads once this organization is set up."
      />
    );
  }

  if (licenseNote !== null) {
    return (
      <AccessNote action="Email us for a license" href={licenseEmailHref} message={licenseNote} />
    );
  }

  const canRenew =
    launchStage === "paid" &&
    accessState === "restricted" &&
    viewerRole === "owner" &&
    !onboardingRequired;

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
