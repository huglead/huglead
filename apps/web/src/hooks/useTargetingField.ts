"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import type { SettingsPage } from "../components/forms/SaveFailedToast";
import { autosaveWait } from "../lib/autosave";
import {
  storedTargeting,
  targetingMerges,
  typedFieldLimits,
  type Targeting,
  type TargetingChanges,
  type TargetingField,
  type TypedField,
} from "../lib/targeting-draft";
import type { Autosave } from "./useAutosave";
import { useProductField } from "./useProductField";
import type { TargetingForm, TypedTargetingForm } from "./useTargetingDraft";
import { useTypedText } from "./useTypedText";

interface TargetingFieldOptions<Field extends TargetingField> {
  canManage: boolean;
  field: Field;
  organizationId: string;
  page: SettingsPage;
  product: ProductDto;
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

// One list of the targeting on a settings page, which saves itself.
export function useTargetingField<Field extends TargetingField>({
  canManage,
  field,
  organizationId,
  page,
  product,
}: Readonly<TargetingFieldOptions<Field>>): SavedTargetingField<Field> {
  const autosave = useProductField<Targeting[Field]>({
    failedText: "Couldn't save this.",
    merge: targetingMerges[field],
    organizationId,
    page,
    product,
    read: (stored) => storedTargeting(stored)[field],
    toChanges: (list) => changeOf(field, list),
    waitMs: autosaveWait.choice,
  });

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
      values: { ...storedTargeting(product), ...changeOf(field, autosave.value) },
    },
  };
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
