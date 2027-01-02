"use client";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import type { SequenceSummaryDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import { campaignSequenceHref } from "../../../lib/campaigns";
import { sendingAccountNames } from "../../../lib/sending";
import { sequenceNumbers, sequenceSummaryOf } from "../../../lib/sequences";
import { ChannelIcon } from "../sequence/ChannelIcon";
import { SequenceStatusChip } from "../sequence/SequenceStatusChip";
import {
  CAMPAIGN_CELLS_CLASS,
  CAMPAIGN_HEADING_CLASS,
  CAMPAIGN_STATUS_CLASS,
  campaignTableRowClass,
} from "./campaign-table-styles";
import { CampaignMenu, type CampaignMenuProps } from "./CampaignMenu";
import { CampaignNumber } from "./CampaignNumber";

interface CampaignTableRowProps extends CampaignMenuProps {
  canManage: boolean;
  organizationSlug: string;
  summaries: readonly SequenceSummaryDto[];
}

export function CampaignTableRow({
  canManage,
  organizationSlug,
  summaries,
  ...menu
}: Readonly<CampaignTableRowProps>) {
  const { campaign, list } = menu;
  const summary = sequenceSummaryOf(summaries, campaign.id);
  const { channels, isEditing, status } = summary;

  return (
    <li
      className={cn(
        campaignTableRowClass(canManage),
        "transition-colors duration-150 last:rounded-b-panel hover:bg-bg-elevated",
        "max-md:first:rounded-t-panel",
      )}
    >
      <div className={CAMPAIGN_HEADING_CLASS}>
        <Link
          className={cn(
            "block truncate text-sm/5 font-medium text-fg outline-none after:absolute",
            "after:inset-0 hover:no-underline focus-visible:after:outline-2",
            "focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
          )}
          href={campaignSequenceHref(organizationSlug, list, campaign)}
        >
          {campaign.name}
        </Link>
        {channels.length === 0 ? null : (
          <p className="mt-0.5 flex h-4.5 items-center gap-3 text-dense/4.5 text-fg-muted">
            {channels.map((channel) => (
              <span className="inline-flex items-center gap-1.5" key={channel}>
                <ChannelIcon channel={channel} className="size-3.5" />
                {sendingAccountNames[channel]}
              </span>
            ))}
          </p>
        )}
      </div>
      <span className={CAMPAIGN_STATUS_CLASS}>
        <SequenceStatusChip held={summary} isEditing={isEditing} status={status} />
      </span>
      <div className={CAMPAIGN_CELLS_CLASS}>
        {sequenceNumbers(summary).map((number) => (
          <CampaignNumber key={number.label} {...number} />
        ))}
      </div>
      {canManage ? (
        <div
          className={cn(
            "z-10 has-aria-expanded:z-20 max-md:absolute max-md:top-1.5 max-md:right-3",
            "md:relative md:-mx-1.5",
          )}
        >
          <CampaignMenu {...menu} pauseLabel="Pause search" resumeLabel="Resume search" />
        </div>
      ) : (
        <ChevronRightIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-fg-faint max-md:hidden"
        />
      )}
    </li>
  );
}
