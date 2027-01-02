"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import { Fragment, type ReactNode } from "react";
import { useChosenCampaign } from "../../../hooks/useChosenCampaign";
import { useReachedLeadLimit } from "../../../hooks/useLeadUsage";
import { campaignHref, campaignNote, type SuggestedSettings } from "../../../lib/campaigns";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import type { SettingsPage } from "../../forms/SaveFailedToast";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { Note } from "../../Note";
import type { ProductSection } from "../product/ProductGate";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { CampaignBreadcrumb } from "./CampaignBreadcrumb";

export interface CampaignSection extends ProductSection {
  campaign: CampaignDto;
  page: SettingsPage;
}

interface CampaignSettingsPageProps {
  children: (section: CampaignSection) => ReactNode;
  hasSearchNote?: boolean;
  route: (organizationSlug: string) => string;
  shows?: SuggestedSettings;
  skeleton: ReactNode;
  title: string;
  titleInfo: ReactNode;
}

export function CampaignSettingsPage({
  children,
  hasSearchNote = true,
  route,
  shows,
  skeleton,
  title,
  titleInfo,
}: Readonly<CampaignSettingsPageProps>) {
  const { id, slug } = useActiveOrganization();
  const { campaign, isError, isLoading, list, refetch } = useChosenCampaign(id);
  const hasReachedLeadLimit = useReachedLeadLimit(id) !== null;

  return (
    <ProductSettingsPage
      breadcrumb={
        <CampaignBreadcrumb campaign={campaign} isLoading={isLoading} organizationSlug={slug} />
      }
      skeleton={skeleton}
      title={title}
      titleInfo={titleInfo}
    >
      {(section) => {
        if (list === undefined || campaign === null) {
          return isError ? (
            <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
          ) : (
            skeleton
          );
        }

        const note = hasSearchNote
          ? campaignNote(campaign, {
              canManage: section.canManage,
              hasReachedLeadLimit,
              isLapsed: section.isLapsed,
              list,
              shows,
            })
          : null;

        return (
          <>
            {note === null ? null : <Note tone={note.tone}>{note.text}</Note>}
            <Fragment key={campaign.id}>
              {children({
                ...section,
                campaign,
                page: {
                  href: campaignHref(route(slug), list.campaigns.length > 1 ? campaign.id : null),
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
