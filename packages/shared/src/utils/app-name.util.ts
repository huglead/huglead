import { cleanUntrustedText } from "./untrusted-text.util.js";

const APP_NAME_MAX_LENGTH = 60;

export function cleanAppName(name: string | null | undefined): string | null {
  const cleaned = cleanUntrustedText(name ?? "", APP_NAME_MAX_LENGTH);

  return cleaned === "" ? null : cleaned;
}
