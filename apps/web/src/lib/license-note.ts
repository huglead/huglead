import type { LeadUsageDto, LicenseProblemDto } from "@huglead/shared/dtos";
import { formatDatetime } from "@huglead/shared/utils";

export function licenseNoteOf(license: LicenseProblemDto): string {
  return license.status === "expired"
    ? `Your license key expired on ${formatDatetime(license.expiresOn, "long")}.`
    : "The key in LICENSE_KEY isn't valid.";
}

export function refusedLicenseNoteOf(usage: LeadUsageDto | undefined): string | null {
  const license = usage?.license ?? null;
  const limit = usage?.limit ?? null;

  return license === null || limit === null
    ? null
    : `${licenseNoteOf(license)} Without a valid one, this account stops at ${String(limit)} people checked.`;
}
