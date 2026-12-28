"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint } from "@huglead/ui";
import { CampaignSettingsPage } from "../campaigns/CampaignSettingsPage";
import { GoalsForm } from "./GoalsForm";
import { GoalsSkeleton } from "./GoalsSkeleton";

const GOALS_INFO = (
  <InfoHint about="Goals">
    New messages use your goal and tone. After you change the pain points, Huglead plans its
    searches again within about 10 minutes.
  </InfoHint>
);

export function GoalsPage() {
  return (
    <CampaignSettingsPage
      route={routes.organizationGoals}
      skeleton={<GoalsSkeleton />}
      title="Goals"
      titleInfo={GOALS_INFO}
    >
      {(section) => <GoalsForm {...section} />}
    </CampaignSettingsPage>
  );
}
