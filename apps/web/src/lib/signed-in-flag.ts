import { prePaintFlagScript, SAVED_FLAG } from "./pre-paint-flag";
import { safeRemoveItem, safeSetItem } from "./storage";
import { storageKeys } from "./storage-keys";

export const SIGNED_IN_ATTRIBUTE = "data-signed-in";

export const signedInScript = prePaintFlagScript(storageKeys.signedIn, SIGNED_IN_ATTRIBUTE);

export function saveSignedIn(isSignedIn: boolean): void {
  const root = document.documentElement;

  if (!isSignedIn && !root.hasAttribute(SIGNED_IN_ATTRIBUTE)) {
    return;
  }

  root.toggleAttribute(SIGNED_IN_ATTRIBUTE, isSignedIn);

  if (isSignedIn) {
    safeSetItem(storageKeys.signedIn, SAVED_FLAG);
  } else {
    safeRemoveItem(storageKeys.signedIn);
  }
}
