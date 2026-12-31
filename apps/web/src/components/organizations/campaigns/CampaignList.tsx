"use client";

import type { CampaignListDto } from "@huglead/shared/dtos";
import { useReachedLeadLimit } from "../../../hooks/useLeadUsage";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import type { ProductSection } from "../product/ProductGate";
import { campaignListClass } from "./campaign-row-styles";
import { CampaignActions } from "./CampaignActions";
import { CampaignRow } from "./CampaignRow";

interface CampaignListProps extends Pick<ProductSection, "canManage" | "isLapsed"> {
  list: CampaignListDto;
}

export function CampaignList({ canManage, isLapsed, list }: Readonly<CampaignListProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const hasReachedLeadLimit = useReachedLeadLimit(organizationId) !== null;

  return (
    <CampaignActions list={list} organizationId={organizationId}>
      {({ actionHint, onRename }) => (
        <ul aria-label="Campaigns" className={campaignListClass(canManage)}>
          {list.campaigns.map((campaign) => (
            <CampaignRow
              actionHint={actionHint}
              campaign={campaign}
              canManage={canManage}
              isLapsed={isLapsed}
              isSearchStopped={isLapsed || hasReachedLeadLimit}
              key={campaign.id}
              list={list}
              onRename={onRename}
              organizationId={organizationId}
              organizationSlug={slug}
            />
          ))}
        </ul>
      )}
    </CampaignActions>
  );
}
