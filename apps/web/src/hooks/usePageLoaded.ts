"use client";

import { useSyncExternalStore } from "react";

function subscribeToLoad(onLoad: () => void): () => void {
  window.addEventListener("load", onLoad);
  return () => window.removeEventListener("load", onLoad);
}

function isPageLoaded(): boolean {
  return document.readyState === "complete";
}

function isLoadedOnServer(): boolean {
  return false;
}

export function usePageLoaded(): boolean {
  return useSyncExternalStore(subscribeToLoad, isPageLoaded, isLoadedOnServer);
}
