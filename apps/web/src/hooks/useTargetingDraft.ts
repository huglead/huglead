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
  withoutSuggestion,
  withoutUnchanged,
  withSuggestion,
  type Targeting,
  type TargetingChanges,
  type TargetingDraft,
  type TargetingField,
  type TargetingProblem,
  type TypedField,
} from "../lib/targeting-draft";
import { useUpdateProduct } from "./useUpdateProduct";

interface UseTargetingDraftOptions {
  isReadOnly?: boolean;
  organizationId: string;
  product: ProductDto | null;
}

type SaveFields = (
  fields: readonly TargetingField[],
  alwaysSaved?: readonly TargetingField[],
) => Promise<boolean>;

export interface TargetingForm {
  change: (changes: TargetingChanges) => void;
  clear: (field: "keywords") => Promise<void>;
  draft: TargetingDraft;
  isEdited: boolean;
  isReadOnly: boolean;
  isSaving: boolean;
  problemOf: (field: TargetingField) => TargetingProblem | null;
  save: SaveFields;
  setTyped: (field: TypedField, text: string) => void;
  suggest: (targets: TargetingChanges) => void;
  typed: TargetingDraft["typed"];
  undoSuggestion: (() => void) | null;
  values: Targeting;
}

export function useTargetingDraft({
  isReadOnly = false,
  organizationId,
  product,
}: UseTargetingDraftOptions): TargetingForm {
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
    draft,
    isEdited: targetingChanges(product, draft, targetingFields) !== null,
    isReadOnly,
    isSaving: isPending,
    problemOf: (field) => (problem?.field === field ? problem : null),
    save,
    setTyped: (field, text) => {
      setProblem(null);
      setDraft((current) => ({ ...current, typed: { ...current.typed, [field]: text } }));
    },
    suggest: (targets) => setDraft((current) => withSuggestion(current, targets, stored)),
    typed: draft.typed,
    undoSuggestion: draft.replaced === undefined ? null : () => setDraft(withoutSuggestion),
    values: draftedTargeting(stored, draft),
  };
}
