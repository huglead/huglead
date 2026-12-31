"use client";

import type { CampaignListDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import type { ProductSection } from "../product/ProductGate";
import { CAMPAIGN_TABLE_CLASS } from "./campaign-table-styles";
import { CampaignActions } from "./CampaignActions";
import { CampaignTableHead } from "./CampaignTableHead";
import { CampaignTableRow } from "./CampaignTableRow";

interface CampaignTableProps extends Pick<ProductSection, "canManage" | "isLapsed"> {
  list: CampaignListDto;
  summaries: readonly SequenceSummaryDto[];
}

export function CampaignTable({
  canManage,
  isLapsed,
  list,
  summaries,
}: Readonly<CampaignTableProps>) {
  const { id: organizationId, slug } = useActiveOrganization();

  return (
    <CampaignActions list={list} organizationId={organizationId}>
      {({ actionHint, onRename }) => (
        <div className={CAMPAIGN_TABLE_CLASS}>
          <CampaignTableHead />
          <ul aria-label="Campaigns">
            {list.campaigns.map((campaign) => (
              <CampaignTableRow
                actionHint={actionHint}
                campaign={campaign}
                canManage={canManage}
                isLapsed={isLapsed}
                key={campaign.id}
                list={list}
                onRename={onRename}
                organizationId={organizationId}
                organizationSlug={slug}
                summaries={summaries}
              />
            ))}
          </ul>
        </div>
      )}
    </CampaignActions>
  );
}
