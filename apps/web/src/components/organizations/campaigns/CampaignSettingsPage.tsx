"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import { Fragment, type ReactNode } from "react";
import { useReachedLeadLimit } from "../../../hooks/useLeadUsage";
import { useOrganizationCampaigns } from "../../../hooks/useOrganizationCampaigns";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { useRequestedCampaignId } from "../../../hooks/useRequestedCampaignId";
import {
  campaignHref,
  campaignNote,
  chosenCampaign,
  type SuggestedSettings,
} from "../../../lib/campaigns";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import type { SettingsPage } from "../../forms/SaveFailedToast";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { Note } from "../../Note";
import { ProductSettingsPage, type ProductSection } from "../product/ProductSettingsPage";
import { CampaignPicker } from "./CampaignPicker";

export interface CampaignSection extends ProductSection {
  campaign: CampaignDto;
  hasSeveralCampaigns: boolean;
  page: SettingsPage;
}

interface CampaignSettingsPageProps {
  children: (section: CampaignSection) => ReactNode;
  route: (organizationSlug: string) => string;
  shows?: SuggestedSettings;
  skeleton: ReactNode;
  title: string;
  titleInfo: ReactNode;
}

export function CampaignSettingsPage({
  children,
  route,
  shows,
  skeleton,
  title,
  titleInfo,
}: Readonly<CampaignSettingsPageProps>) {
  const { id, slug } = useActiveOrganization();
  const { data: product } = useOrganizationProduct(id);
  const { data, isError, refetch } = useOrganizationCampaigns(id, {
    enabled: product?.status !== "building",
  });
  const requestedId = useRequestedCampaignId();
  const hasReachedLeadLimit = useReachedLeadLimit(id) !== null;

  const campaigns = data?.campaigns ?? [];
  const campaign = chosenCampaign(campaigns, requestedId);
  const hasSeveralCampaigns = campaigns.length > 1;
  const path = route(slug);

  return (
    <ProductSettingsPage
      skeleton={skeleton}
      title={title}
      titleInfo={titleInfo}
      toolbar={
        campaign !== null && hasSeveralCampaigns ? (
          <CampaignPicker campaigns={campaigns} chosenId={campaign.id} path={path} />
        ) : null
      }
    >
      {(section) => {
        if (data === undefined || campaign === null) {
          return isError ? (
            <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
          ) : (
            skeleton
          );
        }

        const note = campaignNote(campaign, {
          canManage: section.canManage,
          hasReachedLeadLimit,
          isLapsed: section.isLapsed,
          list: data,
          shows,
        });

        return (
          <>
            {note === null ? null : <Note tone={note.tone}>{note.text}</Note>}
            <Fragment key={campaign.id}>
              {children({
                ...section,
                campaign,
                hasSeveralCampaigns,
                page: {
                  href: campaignHref(path, hasSeveralCampaigns ? campaign.id : null),
                  name: title,
                },
              })}
            </Fragment>
          </>
        );
      }}
    </ProductSettingsPage>
  );
}
