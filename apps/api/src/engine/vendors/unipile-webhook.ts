import { time } from "@huglead/shared/constants";
import { createHmac } from "node:crypto";
import { env } from "../../env.js";
import { isSameText } from "../../lib/same-text.js";

export const EVENTS_KEPT_MS = time.ONE_WEEK;

const TIMESTAMP = "t";
const SIGNATURE = "v0";

function valuesOf(header: string, wanted: string): string[] {
  return header.split(",").flatMap((part) => {
    const [name, value] = part.trim().split("=", 2);
    return name === wanted && value !== undefined && value !== "" ? [value] : [];
  });
}

export function isUnipileSignature(rawBody: Uint8Array, header: string | undefined): boolean {
  const secret = env.UNIPILE_WEBHOOK_SECRET;
  const [timestamp] = valuesOf(header ?? "", TIMESTAMP);

  if (secret === undefined || header === undefined || timestamp === undefined) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return valuesOf(header, SIGNATURE).some((signature) => isSameText(signature, expected));
}
