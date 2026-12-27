"use client";

import { Button } from "@huglead/ui";
import { useRef } from "react";
import { useCompanyProfileFields } from "../../../hooks/useCompanyProfileFields";
import { useWrittenProfile } from "../../../hooks/useWrittenProfile";
import { finishSaves } from "../../../lib/unsaved-changes";
import { AccountSection } from "../../account/AccountSection";
import { AutosaveField, autosavedRows, savesOnEnter } from "../../forms/AutosaveField";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import {
  CompanyNameRow,
  DescriptionField,
  IndustryField,
  KeyFeaturesField,
  NameField,
  SocialProofField,
} from "./CompanyProfileFields";
import { ProfileDraftPanel } from "./ProfileDraftPanel";
import { UnsentDescriptionNote } from "./UnsentDescriptionNote";

export function CompanyProfileForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const descriptionRef = useRef<HTMLElement>(null);
  const { drafted, name } = useCompanyProfileFields(organizationId, product);
  const isDescribed = product.status !== "needs_description";
  const profile = useWrittenProfile({ isDescribed, organizationId, savers: drafted });

  const { description, industry } = drafted;
  const isUnsent =
    description.isHeld &&
    description.status !== "saving" &&
    (isDescribed || description.isOvertaken);
  const startsWithDescription = !isDescribed && !isUnsent;

  // Once the build runs, the other fields can't be saved, so they go first.
  const handleStart = () => {
    if (description.isHeld) {
      void finishSaves();
      description.submit();
    }
  };

  // The buttons go with the note, so the focus moves to the field first.
  const handleSaveMine = () => {
    descriptionRef.current?.focus();
    description.submit();
  };

  const handleUseSaved = () => {
    descriptionRef.current?.focus();
    description.fill(product.description ?? "");
  };

  return (
    <>
      {canManage && !isLapsed ? (
        <ProfileDraftPanel
          isHeld={startsWithDescription}
          isMissing={product.description === null && description.value === ""}
          isUnread={product.isWebsiteUnread}
          profile={profile}
          website={product.website}
        />
      ) : null}

      <ProductSettingsFields canManage={canManage} isLocked={profile.isWriting}>
        <AccountSection
          description="Huglead scores leads and writes messages with this."
          title="What you sell"
        >
          <AutosaveField autosave={description}>
            {({ ref, ...slots }) => (
              <DescriptionField
                input={{
                  onChange: (event) => description.change(event.target.value),
                  ref: (control) => {
                    ref?.(control);
                    descriptionRef.current = control;
                  },
                  rows: 9,
                  value: description.value,
                }}
                {...slots}
              />
            )}
          </AutosaveField>
          {canManage && isUnsent ? (
            <UnsentDescriptionNote
              isBuilding={product.status === "building"}
              isOvertaken={description.isOvertaken}
              onSave={handleSaveMine}
              onUseSaved={handleUseSaved}
              saved={product.description}
            />
          ) : null}
          {canManage && startsWithDescription ? (
            <Button className="self-start" onClick={handleStart} softDisabled={!description.isHeld}>
              {isLapsed ? "Save description" : "Start finding leads"}
            </Button>
          ) : null}
          <AutosaveField autosave={drafted.keyFeatures}>
            {(slots) => <KeyFeaturesField {...autosavedRows(drafted.keyFeatures)} {...slots} />}
          </AutosaveField>
          <AutosaveField autosave={drafted.socialProof}>
            {(slots) => <SocialProofField {...autosavedRows(drafted.socialProof)} {...slots} />}
          </AutosaveField>
        </AccountSection>
        <AccountSection title="Company">
          <CompanyNameRow>
            <AutosaveField autosave={name}>
              {({ ref, ...slots }) => (
                <NameField
                  input={{
                    onChange: (event) => name.change(event.target.value),
                    onKeyDown: savesOnEnter(name),
                    ref,
                    value: name.value,
                  }}
                  {...slots}
                />
              )}
            </AutosaveField>
            <AutosaveField autosave={industry}>
              {(slots) => (
                <IndustryField onChange={industry.change} value={industry.value} {...slots} />
              )}
            </AutosaveField>
          </CompanyNameRow>
        </AccountSection>
      </ProductSettingsFields>
    </>
  );
}
