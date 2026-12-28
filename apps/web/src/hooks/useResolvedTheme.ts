"use client";

import { useSyncExternalStore } from "react";
import { DARK_SYSTEM_QUERY, resolveTheme, type ResolvedTheme } from "../lib/theme";
import { subscribeToTheme } from "./useTheme";

function subscribe(listener: () => void): () => void {
  const unsubscribeFromTheme = subscribeToTheme(listener);
  const system = window.matchMedia(DARK_SYSTEM_QUERY);

  system.addEventListener("change", listener);

  return () => {
    unsubscribeFromTheme();
    system.removeEventListener("change", listener);
  };
}

function getServerSnapshot(): ResolvedTheme {
  return "light";
}

/** The theme the page shows right now: the saved choice, or the system's while none is saved. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribe, resolveTheme, getServerSnapshot);
}
