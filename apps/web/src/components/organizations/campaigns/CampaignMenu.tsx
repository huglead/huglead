"use client";

import { PauseIcon, PencilSquareIcon, PlayIcon } from "@heroicons/react/24/outline";
import type { CampaignDto, CampaignListDto } from "@huglead/shared/dtos";
import { MenuItem } from "@huglead/ui";
import { toast } from "sonner";
import { useSetCampaignStatus } from "../../../hooks/useSetCampaignStatus";
import { campaignErrorText } from "../../../lib/campaigns";
import type { ListHintHandle } from "../../ListHint";
import { RowActionsMenu } from "../../RowActionsMenu";

export interface CampaignMenuProps {
  actionHint: ListHintHandle;
  campaign: CampaignDto;
  isLapsed: boolean;
  list: CampaignListDto;
  onRename: (campaign: CampaignDto) => void;
  organizationId: string;
}

interface CampaignMenuLabels {
  pauseLabel: string;
  resumeLabel: string;
}

export function CampaignMenu({
  actionHint,
  campaign,
  isLapsed,
  list,
  onRename,
  organizationId,
  pauseLabel,
  resumeLabel,
}: Readonly<CampaignMenuLabels & CampaignMenuProps>) {
  const { id: campaignId, name, state } = campaign;
  const setStatus = useSetCampaignStatus({ campaignId, organizationId });

  const pause = () => {
    setStatus.mutate("paused", {
      onError: (err) => {
        toast.error(campaignErrorText(err, "Couldn't pause the campaign. Try again."));
      },
      onSuccess: () => {
        toast.success("Paused. Its leads stay in your list.");
      },
    });
  };

  const resume = () => {
    setStatus.mutate("active", {
      onError: (err) => {
        toast.error(
          campaignErrorText(err, "Couldn't resume the campaign. Try again.", list.activeLimit),
        );
      },
    });
  };

  return (
    <RowActionsMenu actionHint={actionHint} busy={setStatus.isPending} name={name}>
      {(choose) => (
        <>
          <MenuItem onClick={choose(() => onRename(campaign))}>
            <PencilSquareIcon />
            Rename
          </MenuItem>
          {isLapsed ? null : state === "paused" ? (
            <MenuItem onClick={choose(resume)}>
              <PlayIcon />
              {resumeLabel}
            </MenuItem>
          ) : (
            <MenuItem onClick={choose(pause)}>
              <PauseIcon />
              {pauseLabel}
            </MenuItem>
          )}
        </>
      )}
    </RowActionsMenu>
  );
}
