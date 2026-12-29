"use client";

import { routes } from "@huglead/shared/constants";
import { CampaignSettingsPage } from "../campaigns/CampaignSettingsPage";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { MessagesTitleInfo } from "./MessagesTitleInfo";
import { MessageStyleSettings } from "./MessageStyleSettings";

export function MessagesPage() {
  return (
    <CampaignSettingsPage
      hasSearchNote={false}
      route={routes.organizationMessages}
      skeleton={<MessagesSkeleton />}
      title="Messages"
      titleInfo={<MessagesTitleInfo />}
    >
      {(section) => <MessageStyleSettings {...section} />}
    </CampaignSettingsPage>
  );
}
