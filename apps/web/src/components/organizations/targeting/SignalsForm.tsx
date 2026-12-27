"use client";

import { useTargetingSettings } from "../../../hooks/useTargetingSettings";
import type { ProductSection } from "../product/ProductSettingsPage";
import { SignalsField } from "./SignalsField";
import { SingleFieldSection } from "./SingleFieldSection";
import { TargetingFormFrame } from "./TargetingFormFrame";

const FIELDS = ["trackedEvents"] as const;

export function SignalsForm(section: Readonly<ProductSection>) {
  const settings = useTargetingSettings({ ...section, fields: FIELDS });

  return (
    <TargetingFormFrame canManage={section.canManage} settings={settings}>
      <SingleFieldSection
        description="Huglead always looks for posts from people who need what you sell. These add to that. Switching one off stops its searches."
        title="Buying moments"
      >
        <SignalsField targeting={settings.targeting} />
      </SingleFieldSection>
    </TargetingFormFrame>
  );
}
