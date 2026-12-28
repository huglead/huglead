"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint } from "@huglead/ui";
import { CampaignSettingsPage } from "../campaigns/CampaignSettingsPage";
import { TargetingPageForm } from "./TargetingPageForm";
import { TargetingSkeleton } from "./TargetingSkeleton";

const TARGETING_INFO = (
  <InfoHint about="Targeting">
    New leads have to fit what you choose here, and people you skip stay out. The leads in your list
    stay, and hidden leads that fit now come back. Searches that brought no leads are replaced
    within about 10 minutes.
  </InfoHint>
);

export function TargetingPage() {
  return (
    <CampaignSettingsPage
      route={routes.organizationTargeting}
      shows="targets"
      skeleton={<TargetingSkeleton />}
      title="Targeting"
      titleInfo={TARGETING_INFO}
    >
      {(section) => <TargetingPageForm {...section} />}
    </CampaignSettingsPage>
  );
}
