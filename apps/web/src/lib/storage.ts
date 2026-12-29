import { reportError } from "./error-reporting";
import { isAnswerDraftKey, type StorageKey, storageKeys } from "./storage-keys";

function reportStorageError(err: unknown, stage: string, key: StorageKey): void {
  if (isAnswerDraftKey(key)) {
    const reason = err instanceof Error ? err.name : "Error";
    reportError(new Error(`${reason} for an answer draft`), {
      extra: { stage, key: storageKeys.answerDraft },
    });
  } else {
    reportError(err, { extra: { stage, key } });
  }
}

export function safeGetItem(key: StorageKey): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(key);
  } catch (err) {
    reportStorageError(err, "localStorage-get", key);
    return null;
  }
}

export function safeSetItem(key: StorageKey, value: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, value);
  } catch (err) {
    reportStorageError(err, "localStorage-set", key);
  }
}

export function safeRemoveItem(key: StorageKey): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.removeItem(key);
  } catch (err) {
    reportStorageError(err, "localStorage-remove", key);
  }
}

export function safeSessionGetItem(key: StorageKey): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.sessionStorage.getItem(key);
  } catch (err) {
    reportStorageError(err, "sessionStorage-get", key);
    return null;
  }
}

export function safeSessionSetItem(key: StorageKey, value: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.setItem(key, value);
  } catch (err) {
    reportStorageError(err, "sessionStorage-set", key);
  }
}

export function safeSessionRemoveItem(key: StorageKey): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.removeItem(key);
  } catch (err) {
    reportStorageError(err, "sessionStorage-remove", key);
  }
}

export function safeSessionKeys(): StorageKey[] {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    return Object.keys(window.sessionStorage);
  } catch (err) {
    reportError(err, { extra: { stage: "sessionStorage-keys" } });
    return [];
  }
}
