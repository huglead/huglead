"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint } from "@huglead/ui";
import { CampaignSettingsPage } from "../campaigns/CampaignSettingsPage";
import { KeywordsForm } from "./KeywordsForm";
import { KeywordsSkeleton } from "./KeywordsSkeleton";

const KEYWORDS_INFO = (
  <InfoHint about="Keywords">
    Searches for a new keyword start within a few minutes, from the top, as long as there is room.
    Searches for a keyword you remove stop. The leads you have stay.
  </InfoHint>
);

export function KeywordsPage() {
  return (
    <CampaignSettingsPage
      route={routes.organizationKeywords}
      shows="keywords"
      skeleton={<KeywordsSkeleton />}
      title="Keywords"
      titleInfo={KEYWORDS_INFO}
    >
      {(section) => <KeywordsForm {...section} />}
    </CampaignSettingsPage>
  );
}
