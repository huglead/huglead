"use client";

import { useTargetingField } from "../../../hooks/useTargetingField";
import { AutosaveField } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import { SignalsField } from "./SignalsField";
import { SingleFieldSection } from "./SingleFieldSection";

export function SignalsForm({
  campaign,
  canManage,
  organizationId,
  page,
}: Readonly<CampaignSection>) {
  const { autosave, targeting } = useTargetingField({
    campaign,
    canManage,
    field: "trackedEvents",
    organizationId,
    page,
  });

  return (
    <ProductSettingsFields canManage={canManage}>
      <AutosaveField autosave={autosave}>
        {({ status, ...slots }) => (
          <SingleFieldSection
            description="Huglead always looks for posts from people who need what you sell. These add to that. Switching one off stops its searches."
            status={status}
            title="Buying moments"
          >
            <SignalsField targeting={targeting} {...slots} />
          </SingleFieldSection>
        )}
      </AutosaveField>
    </ProductSettingsFields>
  );
}
