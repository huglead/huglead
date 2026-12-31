"use client";

import { TrashIcon } from "@heroicons/react/24/outline";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { Button, Presence } from "@huglead/ui";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useAfterDone } from "../../hooks/useAfterDone";
import { useDeleteOrganization } from "../../hooks/useDeleteOrganization";
import { useExitOrganization } from "../../hooks/useExitOrganization";
import { useOrganizations } from "../../hooks/useOrganizations";
import { useIsAskingToLeave } from "../../hooks/useUnsavedChanges";
import { getErrorMessage } from "../../lib/api-response";
import { leaveFreely } from "../../lib/unsaved-changes";
import { AccountSection } from "../account/AccountSection";
import { DeleteOrganizationDialog } from "./DeleteOrganizationDialog";
import { OnlyOrganizationDialog } from "./OnlyOrganizationDialog";

type DeleteDialog = "confirm" | "only-organization";

interface OrganizationDeleteSectionProps {
  organization: OrganizationDto;
}

export function OrganizationDeleteSection({
  organization,
}: Readonly<OrganizationDeleteSectionProps>) {
  const deleteOrganization = useDeleteOrganization();
  const exitOrganization = useExitOrganization(organization.id, {
    pruneOnUnmount: deleteOrganization.isSuccess,
  });
  const { data: organizations } = useOrganizations();
  const [openDialog, setOpenDialog] = useState<DeleteDialog | null>(null);
  const isAskingToLeave = useIsAskingToLeave();

  const isOnlyOrganization = organizations !== undefined && organizations.length <= 1;

  const closeDialog = useCallback(() => setOpenDialog(null), []);
  const finishDelete = useCallback(() => {
    setOpenDialog(null);
    exitOrganization();
  }, [exitOrganization]);
  const { afterDone } = useAfterDone(finishDelete);

  const handleConfirm = useCallback(async () => {
    try {
      await deleteOrganization.mutateAsync({ organizationId: organization.id });
      leaveFreely();
      afterDone("Organization deleted");
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete organization"));
    }
  }, [afterDone, deleteOrganization, organization.id]);

  if (organization.viewerRole !== "owner") {
    return null;
  }

  return (
    <AccountSection
      description="Deleting an organization can't be undone."
      title="Delete organization"
    >
      <div className="flex justify-end">
        <Button
          color="danger"
          disabled={organizations === undefined}
          onClick={() => setOpenDialog(isOnlyOrganization ? "only-organization" : "confirm")}
          type="button"
          variant="outline"
        >
          <TrashIcon />
          Delete organization
        </Button>
      </div>

      <Presence>
        {openDialog === "confirm" && !isAskingToLeave ? (
          <DeleteOrganizationDialog
            onClose={closeDialog}
            onConfirm={handleConfirm}
            status={deleteOrganization.status}
            organizationName={organization.name}
          />
        ) : null}
      </Presence>

      <Presence>
        {openDialog === "only-organization" && !isAskingToLeave ? (
          <OnlyOrganizationDialog onClose={closeDialog} />
        ) : null}
      </Presence>
    </AccountSection>
  );
}
