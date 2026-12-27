"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import { useMemo, useState } from "react";
import { isReadingWebsite } from "../lib/onboarding-steps";
import {
  draftedTargeting,
  EMPTY_TARGETING_DRAFT,
  storedTargeting,
  targetingChanges,
  targetingFields,
  targetingProblem,
  withChanges,
  withoutFields,
  withoutSaved,
  withoutUnchanged,
  type Targeting,
  type TargetingChanges,
  type TargetingDraft,
  type TargetingField,
  type TargetingProblem,
  type TypedField,
} from "../lib/targeting-draft";
import { useUpdateProduct } from "./useUpdateProduct";

interface UseTargetingDraftOptions {
  organizationId: string;
  product: ProductDto | null;
}

type SaveFields = (
  fields: readonly TargetingField[],
  alwaysSaved?: readonly TargetingField[],
) => Promise<boolean>;

// What a targeting field needs, in onboarding and on a settings page.
export interface TargetingForm {
  change: (changes: TargetingChanges) => void;
  isReadOnly: boolean;
  // Why a step can't be saved. A field that saves itself tells it by itself.
  problemOf?: (field: TargetingField) => TargetingProblem | null;
  values: Targeting;
}

export interface TypedTargetingForm extends TargetingForm {
  setTyped: (field: TypedField, text: string) => void;
  typed: TargetingDraft["typed"];
}

export interface TargetingDraftForm extends TypedTargetingForm {
  clear: (field: "keywords") => Promise<void>;
  isEdited: boolean;
  isSaving: boolean;
  problemOf: (field: TargetingField) => TargetingProblem | null;
  save: SaveFields;
}

export function useTargetingDraft({
  organizationId,
  product,
}: UseTargetingDraftOptions): TargetingDraftForm {
  const [draft, setDraft] = useState(EMPTY_TARGETING_DRAFT);
  const [problem, setProblem] = useState<TargetingProblem | null>(null);
  const { isPending, mutateAsync: updateProduct } = useUpdateProduct();
  const stored = useMemo(() => storedTargeting(product), [product]);

  const isOutdated =
    product !== null && product.onboardingStep !== null && isReadingWebsite(product);
  const current = isPending ? draft : withoutUnchanged(draft, stored);
  const kept = isOutdated ? EMPTY_TARGETING_DRAFT : current;

  if (kept !== draft) {
    setDraft(kept);
  }

  if (isOutdated && problem !== null) {
    setProblem(null);
  }

  // Resolves to what is stored then, or to null when the draft does not fit.
  const saveDraft = async (
    wanted: TargetingDraft,
    fields: readonly TargetingField[],
    alwaysSaved?: readonly TargetingField[],
  ): Promise<Targeting | null> => {
    let found = targetingProblem(product, wanted, fields);
    let saved = product;

    if (found === null && targetingChanges(product, wanted, fields, alwaysSaved) !== null) {
      saved = await updateProduct({
        changes: (latest) => {
          found = targetingProblem(latest, wanted, fields);
          return found === null ? targetingChanges(latest, wanted, fields, alwaysSaved) : null;
        },
        organizationId,
      });
    }

    setProblem(found);
    return found === null ? storedTargeting(saved) : null;
  };

  const save: SaveFields = async (fields, alwaysSaved) => {
    const saved = await saveDraft(draft, fields, alwaysSaved);

    if (saved !== null) {
      setDraft((current) => withoutSaved(current, draft, fields, saved));
    }

    return saved !== null;
  };

  const clear = async (field: "keywords") => {
    const cleared = withChanges(withoutFields(draft, [field]), { [field]: [] }, stored);
    await saveDraft(cleared, [field]);
    setDraft((current) => withoutFields(current, [field]));
  };

  return {
    change: (changes) => {
      setProblem(null);
      setDraft((current) => withChanges(current, changes, stored));
    },
    clear,
    isEdited: targetingChanges(product, draft, targetingFields) !== null,
    isReadOnly: false,
    isSaving: isPending,
    problemOf: (field) => (problem?.field === field ? problem : null),
    save,
    setTyped: (field, text) => {
      setProblem(null);
      setDraft((current) => ({ ...current, typed: { ...current.typed, [field]: text } }));
    },
    typed: draft.typed,
    values: draftedTargeting(stored, draft),
  };
}
