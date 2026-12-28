"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { safeRemoveItem, safeSetItem } from "../lib/storage";
import { storageKeys } from "../lib/storage-keys";
import { applyTheme, parseTheme, readSavedTheme, type Theme } from "../lib/theme";
import { useAfterPageRestore } from "./useAfterPageRestore";

type Listener = () => void;

interface UseTheme {
  setTheme: (theme: Theme) => void;
  theme: Theme;
}

const listeners = new Set<Listener>();
let current: Theme | null = null;

function getSnapshot(): Theme {
  current ??= readSavedTheme();
  return current;
}

function getServerSnapshot(): Theme {
  return "system";
}

export function subscribeToTheme(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function show(theme: Theme): void {
  current = theme;
  applyTheme(theme);
  listeners.forEach((listener) => listener());
}

function showSavedTheme(): void {
  show(readSavedTheme());
}

function handleStorage({ key, newValue }: StorageEvent): void {
  if (key === storageKeys.theme || key === null) {
    show(parseTheme(newValue));
  }
}

function followOtherTabs(): () => void {
  applyTheme(getSnapshot());
  window.addEventListener("storage", handleStorage);

  return () => window.removeEventListener("storage", handleStorage);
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
  return {
    setTheme,
    theme: useSyncExternalStore(subscribeToTheme, getSnapshot, getServerSnapshot),
  };
}

export function useThemeSync(): void {
  useLayoutEffect(followOtherTabs, []);
  useAfterPageRestore(showSavedTheme);
}
