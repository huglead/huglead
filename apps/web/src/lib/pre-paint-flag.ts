import type { StorageKey } from "./storage-keys";

export const SAVED_FLAG = "true";

export function prePaintFlagScript(key: StorageKey, attribute: string): string {
  const [savedKey, flag, name] = [key, SAVED_FLAG, attribute].map((part) => JSON.stringify(part));

  return `try{if(localStorage.getItem(${savedKey})===${flag})document.documentElement.setAttribute(${name},"")}catch(e){}`;
}
