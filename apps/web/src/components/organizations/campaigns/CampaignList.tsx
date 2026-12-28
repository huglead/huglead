"use client";

import type { CampaignListDto } from "@huglead/shared/dtos";
import { Presence } from "@huglead/ui";
import { useState } from "react";
import { useReachedLeadLimit } from "../../../hooks/useLeadUsage";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { ListHint, useListHint } from "../../ListHint";
import type { ProductSection } from "../product/ProductSettingsPage";
import { campaignListClass } from "./campaign-row-styles";
import { CampaignRow } from "./CampaignRow";
import { RenameCampaignDialog } from "./RenameCampaignDialog";

interface CampaignListProps extends Pick<ProductSection, "canManage" | "isLapsed"> {
  list: CampaignListDto;
}

export function CampaignList({ canManage, isLapsed, list }: Readonly<CampaignListProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const hasReachedLeadLimit = useReachedLeadLimit(organizationId) !== null;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const actionHint = useListHint();
  const renaming = list.campaigns.find(({ id }) => id === renamingId);

  return (
    <>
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
            onRename={({ id }) => setRenamingId(id)}
            organizationId={organizationId}
            organizationSlug={slug}
          />
        ))}
      </ul>
      <ListHint handle={actionHint} />

      <Presence>
        {renaming === undefined ? null : (
          <RenameCampaignDialog
            campaign={renaming}
            onClose={() => setRenamingId(null)}
            organizationId={organizationId}
          />
        )}
      </Presence>
    </>
  );
}
