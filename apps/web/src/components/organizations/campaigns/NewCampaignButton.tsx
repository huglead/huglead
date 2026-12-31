"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { Button, Presence } from "@huglead/ui";
import { useState } from "react";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { NewCampaignDialog } from "./NewCampaignDialog";

interface NewCampaignButtonProps {
  nextPage: (organizationSlug: string) => string;
}

export function NewCampaignButton({ nextPage }: Readonly<NewCampaignButtonProps>) {
  const { accessState, id, slug, viewerRole } = useActiveOrganization();
  const [isCreating, setIsCreating] = useState(false);

  return canManageOrganization(viewerRole) && accessState === "normal" ? (
    <>
      <Button onClick={() => setIsCreating(true)}>
        <PlusIcon />
        New campaign
      </Button>
      <Presence>
        {isCreating ? (
          <NewCampaignDialog
            nextPage={nextPage}
            onClose={() => setIsCreating(false)}
            organizationId={id}
            organizationSlug={slug}
          />
        ) : null}
      </Presence>
    </>
  ) : null;
}
