import { derivedUuid } from "../lib/idempotency.js";

const HASH_LENGTH = 8;

interface VersionedRow {
  id: string;
  version: number;
}

export function rowVersionOf({ id, version }: VersionedRow): string {
  return `v${derivedUuid("row-version", `${id}:${String(version)}`).slice(0, HASH_LENGTH)}`;
}
