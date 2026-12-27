"use client";

import { routes } from "@huglead/shared/constants";
import { useSuggestedTargets } from "../../../hooks/useSuggestedTargets";
import { useTargetingField, useTypedTargetingField } from "../../../hooks/useTargetingField";
import { isProfileWritten } from "../../../lib/targeting-suggestion";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../../account/AccountSection";
import { AutosaveField } from "../../forms/AutosaveField";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import { ExclusionsField } from "./ExclusionsField";
import { TargetCompanySizesField } from "./TargetCompanySizesField";
import { TargetCompanyTypesField } from "./TargetCompanyTypesField";
import { TargetIndustriesField } from "./TargetIndustriesField";
import { TargetingSuggestionPanel } from "./TargetingSuggestionPanel";
import { TargetLocationsField } from "./TargetLocationsField";
import { TargetTitlesField } from "./TargetTitlesField";

export function TargetingPageForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const { slug } = useActiveOrganization();
  const shared = {
    canManage,
    organizationId,
    page: { href: routes.organizationTargeting(slug), name: "Targeting" },
    product,
  };
  const titles = useTypedTargetingField({ ...shared, field: "targetTitles" });
  const industries = useTargetingField({ ...shared, field: "targetIndustries" });
  const locations = useTargetingField({ ...shared, field: "targetLocations" });
  const types = useTargetingField({ ...shared, field: "targetCompanyTypes" });
  const sizes = useTargetingField({ ...shared, field: "targetCompanySizes" });
  const exclusions = useTypedTargetingField({ ...shared, field: "exclusions" });
  const suggestion = useSuggestedTargets(organizationId, {
    targetTitles: titles.autosave,
    targetIndustries: industries.autosave,
    targetLocations: locations.autosave,
    targetCompanyTypes: types.autosave,
    targetCompanySizes: sizes.autosave,
  });

  return (
    <>
      {canManage && !isLapsed && suggestion.isNeeded ? (
        <TargetingSuggestionPanel
          isAsking={suggestion.isAsking}
          isProfileWritten={isProfileWritten(product)}
          note={suggestion.note}
          onAsk={suggestion.ask}
          onUndo={suggestion.undo}
          refusal={suggestion.refusal}
        />
      ) : null}

      <ProductSettingsFields canManage={canManage} isLocked={suggestion.isAsking}>
        <AccountSection
          description="Similar titles count too, so a few are enough."
          title="Who to look for"
        >
          <AutosaveField autosave={titles.autosave}>
            {(slots) => <TargetTitlesField targeting={titles.targeting} {...slots} />}
          </AutosaveField>
          <AutosaveField autosave={industries.autosave}>
            {(slots) => <TargetIndustriesField targeting={industries.targeting} {...slots} />}
          </AutosaveField>
          <AutosaveField autosave={locations.autosave}>
            {(slots) => <TargetLocationsField targeting={locations.targeting} {...slots} />}
          </AutosaveField>
        </AccountSection>
        <AccountSection
          description="Leave a group on All when it doesn't matter."
          title="Companies"
        >
          <AutosaveField autosave={types.autosave}>
            {(slots) => <TargetCompanyTypesField targeting={types.targeting} {...slots} />}
          </AutosaveField>
          <AutosaveField autosave={sizes.autosave}>
            {(slots) => <TargetCompanySizesField targeting={sizes.targeting} {...slots} />}
          </AutosaveField>
        </AccountSection>
        <AccountSection
          description="Posts and people that mention these are skipped."
          title="Who to skip"
        >
          <AutosaveField autosave={exclusions.autosave}>
            {(slots) => <ExclusionsField targeting={exclusions.targeting} {...slots} />}
          </AutosaveField>
        </AccountSection>
      </ProductSettingsFields>
    </>
  );
}
