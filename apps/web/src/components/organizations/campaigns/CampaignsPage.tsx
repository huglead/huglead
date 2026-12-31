"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint, Text } from "@huglead/ui";
import { useOrganizationCampaigns } from "../../../hooks/useOrganizationCampaigns";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { useSequences } from "../../../hooks/useSequences";
import { activeCampaignsText } from "../../../lib/campaigns";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { CampaignList } from "./CampaignList";
import { CampaignsSkeleton } from "./CampaignsSkeleton";
import { CampaignTablePage } from "./CampaignTablePage";
import { NewCampaignButton } from "./NewCampaignButton";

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
  const { id } = useActiveOrganization();
  const { data: product } = useOrganizationProduct(id);
  const {
    data: loadedList,
    isError,
    refetch,
  } = useOrganizationCampaigns(id, { enabled: product?.status !== "building" });
  const { data: sequences, isPending: isUndecided } = useSequences(id, { enabled: true });
  const list = isUndecided ? undefined : loadedList;
  const failure = isError ? (
    <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
  ) : null;

  if (sequences?.status === "on") {
    return <CampaignTablePage failure={failure} list={list} summaries={sequences.campaigns} />;
  }

  return (
    <ProductSettingsPage
      skeleton={<CampaignsSkeleton />}
      title="Campaigns"
      titleInfo={CAMPAIGNS_INFO}
      toolbar={
        list === undefined ? null : (
          <div className="flex min-h-9 items-center justify-between gap-4">
            <Text className="text-fg-soft">{activeCampaignsText(list)}</Text>
            <NewCampaignButton nextPage={routes.organizationTargeting} />
          </div>
        )
      }
    >
      {({ canManage, isLapsed }) =>
        list === undefined ? (
          (failure ?? <CampaignsSkeleton />)
        ) : (
          <CampaignList canManage={canManage} isLapsed={isLapsed} list={list} />
        )
      }
    </ProductSettingsPage>
  );
}
