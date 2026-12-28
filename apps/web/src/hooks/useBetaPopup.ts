"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { BetaPopupState } from "../lib/beta-popup-state";
import { safeSessionGetItem, safeSessionSetItem } from "../lib/storage";
import { storageKeys, type StorageKey } from "../lib/storage-keys";

export interface UseBetaPopup {
  close: () => void;
  isOpen: boolean;
  isReopened: boolean;
}

interface BetaPopupStore {
  closed: Readonly<Record<BetaPopupState, boolean>>;
  isReopened: boolean;
}

type Listener = () => void;

const CLOSED_KEYS: Readonly<Record<BetaPopupState, StorageKey>> = {
  end: storageKeys.betaEndClosed,
  welcome: storageKeys.betaWelcomeClosed,
};
const CLOSED = "true";

const listeners = new Set<Listener>();
let store: BetaPopupStore | null = null;

function subscribe(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function isStoredAsClosed(state: BetaPopupState): boolean {
  return safeSessionGetItem(CLOSED_KEYS[state]) !== null;
}

function getSnapshot(): BetaPopupStore {
  store ??= {
    closed: { end: isStoredAsClosed("end"), welcome: isStoredAsClosed("welcome") },
    isReopened: false,
  };

  return store;
}

function getServerSnapshot(): BetaPopupStore | null {
  return null;
}

function update(next: BetaPopupStore): void {
  store = next;
  listeners.forEach((l) => l());
}

export function reopenBetaPopup(): void {
  update({ ...getSnapshot(), isReopened: true });
}

export function useBetaPopup(state: BetaPopupState | null): UseBetaPopup {
  const value = useSyncExternalStore<BetaPopupStore | null>(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const isReopened = value?.isReopened === true;

  const close = useCallback(() => {
    if (state === null) {
      return;
    }

    safeSessionSetItem(CLOSED_KEYS[state], CLOSED);
    update({ closed: { ...getSnapshot().closed, [state]: true }, isReopened: false });
  }, [state]);

  return {
    close,
    isOpen: state !== null && (isReopened || value?.closed[state] === false),
    isReopened,
  };
}
