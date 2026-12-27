"use client";

import { usePresence } from "@huglead/ui";
import { useEffect, useState } from "react";
import type * as z from "zod";
import { useStore } from "zustand";
import { toastSaveFailed, type SettingsPage } from "../components/forms/SaveFailedToast";
import {
  FieldSaver,
  fieldView,
  type AutosaveCheck,
  type AutosavePhase,
  type FieldSaverInput,
  type SuggestionPhase,
} from "../lib/autosave";
import { useFieldArea, type FieldArea } from "./useFieldArea";

export interface UseAutosaveInput<T> extends Omit<FieldSaverInput<T>, "onFailedAfterLeaving"> {
  page: SettingsPage;
}

export interface Autosave<T> {
  // Goes on every element that shows a part of the value, for it to be saved on leaving them all.
  area: FieldArea;
  // `waitMs` is for a change that waits differently from the field, such as a removed row.
  change: (value: T, waitMs?: number | null) => void;
  error: string | null;
  // Saves a value that nobody typed, such as one to go back to. `isHeld` is for one that was asked
  // for while the field was held.
  fill: (value: T, isHeld?: boolean) => void;
  // Saves now, and resolves to whether everything is stored. Works also once the page is gone.
  finish: () => Promise<boolean>;
  // For Enter: saves now, with the user still in the field.
  flush: () => void;
  // Whether there is a value that waits for `submit`.
  isHeld: boolean;
  // Whether others stored a value since the user began the one that waits.
  isOvertaken: boolean;
  retry: (() => void) | null;
  status: AutosavePhase;
  submit: () => void;
  // Saves a value that nobody chose, only while there is nothing but `empty`, here and stored.
  suggest: (value: T, empty: T) => void;
  suggestion: SuggestionPhase;
  value: T;
}

export function checkWithSchema<T>(schema: z.ZodType<T>, draft: unknown): AutosaveCheck<T> {
  const parsed = schema.safeParse(draft);

  if (parsed.success) {
    return { ok: true, value: parsed.data };
  }

  return { error: parsed.error.issues[0]?.message ?? "", ok: false };
}

export function useAutosave<T>({ page, ...rest }: UseAutosaveInput<T>): Autosave<T> {
  const input = { ...rest, onFailedAfterLeaving: () => toastSaveFailed(page) };
  const { exiting } = usePresence();
  const [field] = useState(() => new FieldSaver(input));
  const state = useStore(field.store);
  const { error, isFailed, isHeld, isOvertaken, status } = fieldView(state, input);

  const area = useFieldArea(() => field.leave());

  useEffect(() => field.update(input));

  useEffect(() => (exiting ? undefined : field.open()), [exiting, field]);

  const flush = () => void field.flush();

  return {
    area,
    change: (value, waitMs) => field.change(value, waitMs),
    error,
    fill: (value, isHeldNow) => field.fill(value, isHeldNow),
    finish: () => field.finish(),
    flush,
    isHeld,
    isOvertaken,
    retry: isFailed ? flush : null,
    status,
    submit: () => field.submit(),
    suggest: (value, empty) => field.suggest(value, empty),
    suggestion: state.suggestion,
    value: state.draft,
  };
}
