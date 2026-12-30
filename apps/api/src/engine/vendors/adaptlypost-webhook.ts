import { createHmac } from "node:crypto";
import { env } from "../../env.js";
import { isSameText } from "../../lib/same-text.js";

export interface SignedHeaders {
  signature: string | undefined;
  timestamp: string | undefined;
}

export function isAdaptlyPostSignature(
  rawBody: Uint8Array,
  { signature, timestamp }: SignedHeaders,
): boolean {
  const secret = env.ADAPTLYPOST_WEBHOOK_SECRET;

  if (secret === undefined || signature === undefined || timestamp === undefined) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");

  return isSameText(signature, `sha256=${expected}`);
}
