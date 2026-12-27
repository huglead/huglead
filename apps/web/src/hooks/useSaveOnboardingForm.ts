"use client";

import type { UpdateProductBody } from "@huglead/shared/validators";
import type { RefObject } from "react";
import {
  mergedWrittenLists,
  type ListProblem,
  type WrittenList,
  type WrittenLists,
} from "../lib/product-lists";
import { useUpdateProduct } from "./useUpdateProduct";

interface SaveOnboardingFormOptions<Field extends WrittenList> {
  before: RefObject<WrittenLists<Field>>;
  fields: readonly Field[];
  organizationId: string;
}

interface SaveOnboardingForm<Field extends WrittenList> {
  isSaving: boolean;
  save: (values: UpdateProductBody & WrittenLists<Field>) => Promise<ListProblem<Field>[]>;
}

// Saves a step's form, whose lists keep what others changed since the person began to edit them.
// Nothing is saved when it resolves to problems.
export function useSaveOnboardingForm<Field extends WrittenList>({
  before,
  fields,
  organizationId,
}: SaveOnboardingFormOptions<Field>): SaveOnboardingForm<Field> {
  const { isPending: isSaving, mutateAsync: updateProduct } = useUpdateProduct();

  const save = async (values: UpdateProductBody & WrittenLists<Field>) => {
    // What the page hears of while this save waits for its turn is not something the person removed.
    const startedFrom = before.current;
    let problems: ListProblem<Field>[] = [];

    await updateProduct({
      changes: (latest) => {
        const merged = mergedWrittenLists(fields, {
          before: startedFrom,
          mine: values,
          theirs: latest,
        });
        ({ problems } = merged);
        return problems.length === 0 ? { ...values, ...merged.lists } : null;
      },
      organizationId,
    });

    return problems;
  };

  return { isSaving, save };
}
