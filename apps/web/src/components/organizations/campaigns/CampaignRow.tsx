"use client";

import { Chip, cn, Link, Text } from "@huglead/ui";
import {
  campaignChip,
  campaignGoalsHref,
  campaignLeadsHref,
  campaignLeadsText,
} from "../../../lib/campaigns";
import {
  CAMPAIGN_FACTS_CLASS,
  CAMPAIGN_MENU_CLASS,
  CAMPAIGN_ROW_CLASS,
  CAMPAIGN_TEXT_CLASS,
} from "./campaign-row-styles";
import { CampaignMenu, type CampaignMenuProps } from "./CampaignMenu";

interface CampaignRowProps extends CampaignMenuProps {
  canManage: boolean;
  isSearchStopped: boolean;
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
  const { idealCustomer, name, state } = campaign;
  const { color, label } = campaignChip(state, isSearchStopped);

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
          <CampaignMenu
            actionHint={actionHint}
            campaign={campaign}
            isLapsed={isLapsed}
            list={list}
            onRename={onRename}
            organizationId={organizationId}
            pauseLabel="Pause"
            resumeLabel="Resume"
          />
        </div>
      ) : null}
    </li>
  );
}
