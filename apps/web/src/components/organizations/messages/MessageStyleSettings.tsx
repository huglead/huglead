"use client";

import { useMessageStyle } from "../../../hooks/useMessageStyle";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { MessageStyleForm } from "./MessageStyleForm";

type MessageStyleSettingsProps = Omit<CampaignSection, "product">;

export function MessageStyleSettings({
  campaign,
  canManage,
  isLapsed,
  organizationId,
  page,
}: Readonly<MessageStyleSettingsProps>) {
  const {
    data: style,
    isPending,
    refetch,
  } = useMessageStyle({ campaignId: campaign.id, organizationId });

  if (isPending) {
    return <MessagesSkeleton />;
  }

  if (style === undefined) {
    return <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />;
  }

  return (
    <MessageStyleForm
      campaign={campaign}
      canManage={canManage}
      isLapsed={isLapsed}
      organizationId={organizationId}
      page={page}
      style={style}
    />
  );
}
