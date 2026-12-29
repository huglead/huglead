"use client";

import { PauseIcon, PencilSquareIcon, PlayIcon } from "@heroicons/react/24/outline";
import type { CampaignDto, CampaignListDto } from "@huglead/shared/dtos";
import { Chip, cn, Link, MenuItem, Text } from "@huglead/ui";
import { toast } from "sonner";
import { useSetCampaignStatus } from "../../../hooks/useSetCampaignStatus";
import {
  campaignChip,
  campaignErrorText,
  campaignGoalsHref,
  campaignLeadsHref,
  campaignLeadsText,
} from "../../../lib/campaigns";
import type { ListHintHandle } from "../../ListHint";
import { RowActionsMenu } from "../../RowActionsMenu";
import {
  CAMPAIGN_FACTS_CLASS,
  CAMPAIGN_MENU_CLASS,
  CAMPAIGN_ROW_CLASS,
  CAMPAIGN_TEXT_CLASS,
} from "./campaign-row-styles";

interface CampaignRowProps {
  actionHint: ListHintHandle;
  campaign: CampaignDto;
  canManage: boolean;
  isLapsed: boolean;
  isSearchStopped: boolean;
  list: CampaignListDto;
  onRename: (campaign: CampaignDto) => void;
  organizationId: string;
  organizationSlug: string;
}

export function CampaignRow({
  actionHint,
  campaign,
  canManage,
  isLapsed,
  isSearchStopped,
  list,
  onRename,
  organizationId,
  organizationSlug,
}: Readonly<CampaignRowProps>) {
  const { id: campaignId, idealCustomer, name, state } = campaign;
  const setStatus = useSetCampaignStatus({ campaignId, organizationId });
  const { color, label } = campaignChip(state, isSearchStopped);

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
    <li
      className={cn(
        CAMPAIGN_ROW_CLASS,
        "group/row transition-colors duration-150 hover:bg-bg-elevated",
      )}
    >
      <div className={CAMPAIGN_TEXT_CLASS} title={idealCustomer}>
        <Link
          className={cn(
            "max-w-full self-start truncate text-sm/5 font-medium text-fg outline-none",
            "after:absolute after:inset-0 group-first/row:after:rounded-t-panel",
            "group-last/row:after:rounded-b-panel hover:no-underline",
            "focus-visible:after:outline-2 focus-visible:after:-outline-offset-2",
            "focus-visible:after:outline-accent",
          )}
          href={campaignGoalsHref(organizationSlug, list, campaign)}
        >
          {name}
        </Link>
        <Text className="truncate text-dense/4.5 text-fg-muted">{idealCustomer}</Text>
      </div>

      <div className={CAMPAIGN_FACTS_CLASS}>
        <span className="flex">
          <Chip color={color}>{label}</Chip>
        </span>
        <Link
          className="relative z-10 -my-2 py-2 text-sm/5 whitespace-nowrap text-fg-soft sm:text-right"
          href={campaignLeadsHref(organizationSlug, list, campaign)}
        >
          {campaignLeadsText(campaign)}
        </Link>
      </div>

      {canManage ? (
        <div className={CAMPAIGN_MENU_CLASS}>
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
                    Resume
                  </MenuItem>
                ) : (
                  <MenuItem onClick={choose(pause)}>
                    <PauseIcon />
                    Pause
                  </MenuItem>
                )}
              </>
            )}
          </RowActionsMenu>
        </div>
      ) : null}
    </li>
  );
}
