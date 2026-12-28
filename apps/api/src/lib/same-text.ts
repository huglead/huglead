import { timingSafeEqual } from "node:crypto";

export function isSameText(given: string, expected: string): boolean {
  const bytes = Buffer.from(given);
  const expectedBytes = Buffer.from(expected);

  return bytes.length === expectedBytes.length && timingSafeEqual(bytes, expectedBytes);
}
