"use client";

import { Button } from "@huglead/ui";
import { useRef, useState } from "react";
import { useCompanyProfileFields } from "../../../hooks/useCompanyProfileFields";
import { useProfileDraft } from "../../../hooks/useProfileDraft";
import { toCompanyProfileFormValues } from "../../../lib/company-profile-form";
import {
  draftedFields,
  fieldsToKeep,
  isSameDraft,
  type DraftedFields,
} from "../../../lib/profile-draft";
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

interface WrittenProfile {
  before: DraftedFields;
  written: DraftedFields;
}

export function CompanyProfileForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const [undoable, setUndoable] = useState<WrittenProfile | null>(null);
  const descriptionRef = useRef<HTMLElement>(null);
  const { data: answer, isError, isPending: isWriting, mutate } = useProfileDraft(organizationId);
  const { drafted, name } = useCompanyProfileFields(organizationId, product);

  const refusal = answer?.status === "refused" ? answer.reason : isError ? "unavailable" : null;
  const isDescribed = product.status !== "needs_description";
  const { description, industry } = drafted;
  const canStart = description.isHeld || description.retry !== null;
  const isUnsent =
    description.isHeld &&
    description.status !== "saving" &&
    (isDescribed || description.isOvertaken);
  const shown: DraftedFields = {
    description: description.value,
    industry: industry.value,
    keyFeatures: drafted.keyFeatures.value,
    socialProof: drafted.socialProof.value,
  };

  // Undo would take back what anybody changed since, so it goes with the first change.
  if (
    undoable !== null &&
    (!isSameDraft(shown, undoable.written) ||
      Object.values(drafted).some(({ isOvertaken }) => isOvertaken))
  ) {
    setUndoable(null);
  }

  const fill = (values: DraftedFields, isHeld = false) => {
    description.fill(values.description, isHeld);
    industry.fill(values.industry);
    drafted.keyFeatures.fill(values.keyFeatures);
    drafted.socialProof.fill(values.socialProof);
  };

  const handleWrite = () => {
    if (isWriting) {
      return;
    }

    const before = fieldsToKeep(shown, toCompanyProfileFormValues(product));

    mutate(
      { description: shown.description.trim() === "" ? null : shown.description },
      {
        onSuccess: (outcome) => {
          if (outcome.status === "written") {
            const written = draftedFields(before, outcome.draft);
            setUndoable({ before, written });
            fill(written, !isDescribed);
          }
        },
      },
    );
  };

  const handleUndo = (before: DraftedFields) => {
    setUndoable(null);
    fill(before);
  };

  // Once the build runs, the other fields can't be saved, so they go first.
  const handleStart = () => {
    if (canStart) {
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
          isFromWebsite={answer?.status === "written" && answer.draft.fromWebsite}
          isHeld={!isDescribed}
          isMissing={product.description === null && description.value === ""}
          isSaved={Object.values(drafted).every(
            ({ error, isHeld, status }) => error === null && !isHeld && status !== "saving",
          )}
          isUnread={product.isWebsiteUnread}
          isWriting={isWriting}
          onUndo={undoable === null ? null : () => handleUndo(undoable.before)}
          onWrite={handleWrite}
          refusal={refusal}
          website={product.website}
        />
      ) : null}

      <ProductSettingsFields canManage={canManage} isLocked={isWriting}>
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
          {canManage && !isDescribed && !isUnsent ? (
            <Button className="self-start" onClick={handleStart} softDisabled={!canStart}>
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
