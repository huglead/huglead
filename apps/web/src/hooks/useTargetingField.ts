"use client";

import type { CampaignDto, ProductDto } from "@huglead/shared/dtos";
import type { SettingsPage } from "../components/forms/SaveFailedToast";
import { autosaveWait } from "../lib/autosave";
import {
  storedTargeting,
  targetingMerges,
  typedFieldLimits,
  type StoredTargeting,
  type Targeting,
  type TargetingChanges,
  type TargetingField,
  type TypedField,
} from "../lib/targeting-draft";
import type { Autosave } from "./useAutosave";
import { useCampaignField } from "./useCampaignField";
import { useProductField } from "./useProductField";
import type { TargetingForm, TypedTargetingForm } from "./useTargetingDraft";
import { useTypedText } from "./useTypedText";

interface PageFieldOptions {
  canManage: boolean;
  organizationId: string;
  page: SettingsPage;
}

interface TargetingFieldOptions<Field extends TargetingField> extends PageFieldOptions {
  campaign: CampaignDto;
  field: Field;
}

interface CompetitorsFieldOptions extends PageFieldOptions {
  product: ProductDto;
}

interface ShownTargeting {
  canManage: boolean;
  stored: StoredTargeting;
}

export interface SavedTargetingField<
  Field extends TargetingField,
  Form extends TargetingForm = TargetingForm,
> {
  autosave: Autosave<Targeting[Field]>;
  targeting: Form;
}

function changeOf<Field extends TargetingField>(
  field: Field,
  list: Targeting[Field],
): TargetingChanges {
  const changes: TargetingChanges = {};
  changes[field] = list;

  return changes;
}

function listFieldOf<Field extends TargetingField>(field: Field) {
  return {
    failedText: "Couldn't save this.",
    merge: targetingMerges[field],
    read: (stored: StoredTargeting) => storedTargeting(stored)[field],
    toChanges: (list: Targeting[Field]) => changeOf(field, list),
    waitMs: autosaveWait.choice,
  };
}

function savedFieldOf<Field extends TargetingField>(
  field: Field,
  autosave: Autosave<Targeting[Field]>,
  { canManage, stored }: ShownTargeting,
): SavedTargetingField<Field> {
  return {
    autosave,
    targeting: {
      change: (changes) => {
        const list: Targeting[Field] | undefined = changes[field];

        if (list !== undefined) {
          autosave.change(list);
        }
      },
      isReadOnly: !canManage,
      values: { ...storedTargeting(stored), ...changeOf(field, autosave.value) },
    },
  };
}

export function useTargetingField<Field extends Exclude<TargetingField, "competitors">>({
  campaign,
  canManage,
  field,
  organizationId,
  page,
}: Readonly<TargetingFieldOptions<Field>>): SavedTargetingField<Field> {
  const autosave = useCampaignField<Targeting[Field]>({
    ...listFieldOf(field),
    campaign,
    organizationId,
    page,
  });

  return savedFieldOf(field, autosave, { canManage, stored: campaign });
}

export function useCompetitorsField({
  canManage,
  organizationId,
  page,
  product,
}: Readonly<CompetitorsFieldOptions>): SavedTargetingField<"competitors"> {
  const field = "competitors";
  const autosave = useProductField({ ...listFieldOf(field), organizationId, page, product });

  return savedFieldOf(field, autosave, { canManage, stored: product });
}

export function useTypedTargetingField(
  options: Readonly<TargetingFieldOptions<TypedField>>,
): SavedTargetingField<TypedField, TypedTargetingForm> {
  const { field } = options;
  const { autosave, targeting } = useTargetingField(options);
  const { setText, text } = useTypedText(autosave, typedFieldLimits[field]);

  return {
    autosave,
    targeting: {
      ...targeting,
      setTyped: (_field, typed) => setText(typed),
      typed: { [field]: text },
    },
  };
}
