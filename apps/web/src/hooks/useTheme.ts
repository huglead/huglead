"use client";

import { useSyncExternalStore } from "react";
import { safeGetItem, safeRemoveItem, safeSetItem } from "../lib/storage";
import { storageKeys } from "../lib/storage-keys";
import { applyTheme, parseTheme, type Theme } from "../lib/theme";

type Listener = () => void;

interface UseTheme {
  setTheme: (theme: Theme) => void;
  theme: Theme;
}

const listeners = new Set<Listener>();
let current: Theme | null = null;

function getSnapshot(): Theme {
  current ??= parseTheme(safeGetItem(storageKeys.theme));
  return current;
}

function getServerSnapshot(): Theme {
  return "system";
}

function show(theme: Theme): void {
  current = theme;
  applyTheme(theme);
  listeners.forEach((listener) => listener());
}

function handleStorage(event: StorageEvent): void {
  if (event.key === storageKeys.theme) {
    show(parseTheme(event.newValue));
  }
}

function subscribe(listener: Listener): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", handleStorage);
  }

  listeners.add(listener);

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0) {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

function setTheme(theme: Theme): void {
  if (theme === "system") {
    safeRemoveItem(storageKeys.theme);
  } else {
    safeSetItem(storageKeys.theme, theme);
  }

  show(theme);
}

export function useTheme(): UseTheme {
  return { setTheme, theme: useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) };
}
