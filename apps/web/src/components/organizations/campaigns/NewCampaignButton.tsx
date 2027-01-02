"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@huglead/ui";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";

interface NewCampaignButtonProps {
  onClick: () => void;
}

export function NewCampaignButton({ onClick }: Readonly<NewCampaignButtonProps>) {
  const { accessState, viewerRole } = useActiveOrganization();

  return canManageOrganization(viewerRole) && accessState === "normal" ? (
    <Button onClick={onClick}>
      <PlusIcon />
      New campaign
    </Button>
  ) : null;
}
