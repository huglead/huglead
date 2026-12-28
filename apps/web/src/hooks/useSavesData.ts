"use client";

import { useSyncExternalStore } from "react";
import { savesData } from "../lib/saves-data";
import { noopSubscribe } from "./useIsHydrated";

function savesDataOnServer(): boolean {
  return false;
}

export function useSavesData(): boolean {
  return useSyncExternalStore(noopSubscribe, savesData, savesDataOnServer);
}
