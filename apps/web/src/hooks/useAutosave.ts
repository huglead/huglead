"use client";

import { usePresence } from "@huglead/ui";
import { useEffect, useState } from "react";
import type * as z from "zod";
import { useStore } from "zustand";
import { toastSaveFailed, type SettingsPage } from "../components/forms/SaveFailedToast";
import {
  FieldSaver,
  fieldView,
  savableValue,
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
  area: FieldArea;
  before: T;
  change: (value: T, waitMs?: number | null) => void;
  error: string | null;
  fill: (value: T) => void;
  finish: () => Promise<boolean>;
  flush: () => void;
  isHeld: boolean;
  isOvertaken: boolean;
  retry: (() => void) | null;
  savable: T;
  saved: T;
  status: AutosavePhase;
  submit: () => void;
  suggest: (value: T, over: T, isHeld?: boolean, stored?: T) => void;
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
    before: state.before,
    change: (value, waitMs) => field.change(value, waitMs),
    error,
    fill: (value) => field.fill(value),
    finish: () => field.finish(),
    flush,
    isHeld,
    isOvertaken,
    retry: isFailed ? flush : null,
    savable: savableValue(state, input),
    saved: state.saved,
    status,
    submit: () => field.submit(),
    suggest: (value, over, wasHeld, stored) => field.suggest(value, over, wasHeld, stored),
    suggestion: state.suggestion,
    value: state.draft,
  };
}
