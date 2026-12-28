import type { LicenseProblemDto } from "@huglead/shared/dtos";
import { formatDatetime } from "@huglead/shared/utils";

export function licenseNoteOf(license: LicenseProblemDto): string {
  return license.status === "expired"
    ? `Your license key expired on ${formatDatetime(license.expiresOn, "long")}.`
    : "The key in LICENSE_KEY isn't valid.";
}
