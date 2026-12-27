"use client";

import { useEffect } from "react";
import { useStore } from "zustand";
import {
  hasSeveralUnsavedForms,
  hasUnfinishedSaves,
  hasUnsavedChanges,
  isAskingToLeave,
  trackUnsavedForm,
  unsavedChangesStore,
} from "../lib/unsaved-changes";

export function useUnsavedChanges(isUnsaved: boolean): void {
  useEffect(() => (isUnsaved ? trackUnsavedForm() : undefined), [isUnsaved]);
}

export function useHasUnsavedEdits(): boolean {
  return useStore(
    unsavedChangesStore,
    (state) => hasUnsavedChanges(state) || hasUnfinishedSaves(state),
  );
}

export function useHasSeveralUnsavedForms(): boolean {
  return useStore(unsavedChangesStore, hasSeveralUnsavedForms);
}

export function useIsAskingToLeave(): boolean {
  return useStore(unsavedChangesStore, isAskingToLeave);
}
