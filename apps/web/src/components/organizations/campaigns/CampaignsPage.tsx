"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint, Presence, Text } from "@huglead/ui";
import { useState } from "react";
import { useAfterPageData } from "../../../hooks/useAfterPageData";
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
  const { id, slug } = useActiveOrganization();
  const { data: product } = useOrganizationProduct(id);
  const {
    data: list,
    isError,
    refetch,
  } = useOrganizationCampaigns(id, { enabled: product?.status !== "building" });
  const isAfterPageData = useAfterPageData();
  const { data: sequences } = useSequences(id, { enabled: isAfterPageData });
  const [isCreating, setIsCreating] = useState(false);
  const hasSequences = sequences?.status === "on";
  const newButton =
    list === undefined ? null : <NewCampaignButton onClick={() => setIsCreating(true)} />;
  const failure = isError ? (
    <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
  ) : null;

  return (
    <>
      {hasSequences ? (
        <CampaignTablePage
          action={newButton}
          failure={failure}
          list={list}
          summaries={sequences.campaigns}
        />
      ) : (
        <ProductSettingsPage
          skeleton={<CampaignsSkeleton />}
          title="Campaigns"
          titleInfo={CAMPAIGNS_INFO}
          toolbar={
            list === undefined ? null : (
              <div className="flex min-h-9 items-center justify-between gap-4">
                <Text className="text-fg-soft">{activeCampaignsText(list)}</Text>
                {newButton}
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
      )}
      <Presence>
        {isCreating ? (
          <NewCampaignDialog
            nextPage={hasSequences ? routes.organizationSequence : routes.organizationTargeting}
            onClose={() => setIsCreating(false)}
            organizationId={id}
            organizationSlug={slug}
          />
        ) : null}
      </Presence>
    </>
  );
}
