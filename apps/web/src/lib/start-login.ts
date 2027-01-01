import { safeSessionGetItem, safeSessionRemoveItem, safeSessionSetItem } from "./storage";
import { storageKeys } from "./storage-keys";

/** A login leaves the page. Only one that began in "Ready to start?" goes on there afterwards. */
export function noteLogin(campaignId: string, isStarting: boolean): void {
  if (isStarting) {
    safeSessionSetItem(storageKeys.startLogin, campaignId);
  } else {
    safeSessionRemoveItem(storageKeys.startLogin);
  }
}

export function wasStarting(campaignId: string): boolean {
  return safeSessionGetItem(storageKeys.startLogin) === campaignId;
}
