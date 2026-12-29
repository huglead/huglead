"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { Button, InfoHint, Presence, Text } from "@huglead/ui";
import { useState } from "react";
import { useOrganizationCampaigns } from "../../../hooks/useOrganizationCampaigns";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { activeCampaignsText } from "../../../lib/campaigns";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { CampaignList } from "./CampaignList";
import { CampaignsSkeleton } from "./CampaignsSkeleton";
import { NewCampaignDialog } from "./NewCampaignDialog";

const CAMPAIGNS_INFO = (
  <InfoHint about="Campaigns">
    <p>
      Each campaign looks for one kind of customer. The company profile, social accounts and
      competitors are the same for all.
    </p>
    <p>Huglead checks more people than you see here: only the ones who fit become leads.</p>
  </InfoHint>
);

export function CampaignsPage() {
  const { accessState, id, slug, viewerRole } = useActiveOrganization();
  const { data: product } = useOrganizationProduct(id);
  const {
    data: list,
    isError,
    refetch,
  } = useOrganizationCampaigns(id, { enabled: product?.status !== "building" });
  const [isCreating, setIsCreating] = useState(false);
  const canCreate = canManageOrganization(viewerRole) && accessState === "normal";

  return (
    <ProductSettingsPage
      skeleton={<CampaignsSkeleton />}
      title="Campaigns"
      titleInfo={CAMPAIGNS_INFO}
      toolbar={
        list === undefined ? null : (
          <div className="flex min-h-9 items-center justify-between gap-4">
            <Text className="text-fg-soft">{activeCampaignsText(list)}</Text>
            {canCreate ? (
              <Button onClick={() => setIsCreating(true)}>
                <PlusIcon />
                New campaign
              </Button>
            ) : null}
          </div>
        )
      }
    >
      {({ canManage, isLapsed }) => (
        <>
          {list === undefined ? (
            isError ? (
              <LoadErrorRetry
                message="We couldn't load this page."
                onRetry={() => void refetch()}
              />
            ) : (
              <CampaignsSkeleton />
            )
          ) : (
            <CampaignList canManage={canManage} isLapsed={isLapsed} list={list} />
          )}
          <Presence>
            {isCreating ? (
              <NewCampaignDialog
                onClose={() => setIsCreating(false)}
                organizationId={id}
                organizationSlug={slug}
              />
            ) : null}
          </Presence>
        </>
      )}
    </ProductSettingsPage>
  );
}
