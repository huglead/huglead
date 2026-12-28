"use client";

import { getErrorMessage } from "../lib/api-response";
import type { ChangesFrom } from "../lib/save-from-latest";
import { useAutosave, type Autosave, type UseAutosaveInput } from "./useAutosave";
import { SAVE_FAILED_TEXTS } from "./useProductForm";

export interface StoredFieldOptions<T, Stored, Changes> extends Pick<
  UseAutosaveInput<T>,
  "isHeld" | "merge" | "page" | "validate" | "waitMs"
> {
  explain?: (err: unknown) => string | null;
  failedText: string;
  read: (stored: Stored) => T;
  toChanges: (value: T) => Changes;
}

interface UseStoredFieldOptions<T, Stored, Changes>
  extends Pick<UseAutosaveInput<T>, "scope">, StoredFieldOptions<T, Stored, Changes> {
  stored: Stored;
  update: (changes: Changes | ChangesFrom<Stored, Changes>) => Promise<Stored>;
}

export function useStoredField<T, Stored, Changes>({
  explain,
  failedText,
  isHeld,
  merge,
  page,
  read,
  scope,
  stored,
  toChanges,
  update,
  validate,
  waitMs,
}: Readonly<UseStoredFieldOptions<T, Stored, Changes>>): Autosave<T> {
  return useAutosave<T>({
    failureText: (err) => explain?.(err) ?? getErrorMessage(err, failedText, SAVE_FAILED_TEXTS),
    isHeld,
    merge,
    page,
    save: async (value, toStore) => {
      const changesFrom = (latest: Stored) => {
        const wanted = toStore === null ? value : toStore(read(latest));
        return wanted === null ? null : toChanges(wanted);
      };

      return read(await update(toStore === null ? toChanges(value) : changesFrom));
    },
    savedValue: read(stored),
    scope,
    validate,
    waitMs,
  });
}
