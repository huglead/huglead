import type { BrowserContext } from "@playwright/test";
import { storageKeys } from "../../src/lib/storage-keys";
import { webOrigin } from "../ports";

const CLOSED_KEYS = [storageKeys.betaEndClosed, storageKeys.betaWelcomeClosed];

export async function closeBetaPopups(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ({ keys, origin }) => {
      if (window.location.origin === origin) {
        keys.forEach((key) => window.sessionStorage.setItem(key, "true"));
      }
    },
    { keys: CLOSED_KEYS, origin: webOrigin },
  );
}
