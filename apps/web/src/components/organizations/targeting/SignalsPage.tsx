"use client";

import { routes } from "@huglead/shared/constants";
import { InfoHint } from "@huglead/ui";
import { CampaignSettingsPage } from "../campaigns/CampaignSettingsPage";
import { SignalsForm } from "./SignalsForm";
import { SignalsSkeleton } from "./SignalsSkeleton";

const SIGNALS_INFO = (
  <InfoHint about="Signals">
    Changes start within a few minutes. Huglead follows news about companies that are hiring only
    while Job opening or Several openings is on.
  </InfoHint>
);

export function SignalsPage() {
  return (
    <CampaignSettingsPage
      route={routes.organizationSignals}
      skeleton={<SignalsSkeleton />}
      title="Signals"
      titleInfo={SIGNALS_INFO}
    >
      {(section) => <SignalsForm {...section} />}
    </CampaignSettingsPage>
  );
}
