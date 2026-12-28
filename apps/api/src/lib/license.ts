import type { LicenseProblemDto } from "@huglead/shared/dtos";
import { LICENSE_PUBLIC_KEY } from "../constants/license.constant.js";
import { env } from "../env.js";
import { reportError } from "./error-reporting.js";
import { type License, openLicenseKey } from "./license-key.js";
import { once } from "./once.js";

type LicenseState = LicenseProblemDto | { status: "missing" } | { status: "valid" };

type StoredLicense = License | "invalid" | "missing";

const storedLicense = once(async (): Promise<StoredLicense> => {
  if (env.LICENSE_KEY === undefined) {
    return "missing";
  }

  try {
    return await openLicenseKey(env.LICENSE_KEY, LICENSE_PUBLIC_KEY);
  } catch {
    // The report names no cause, because a parse error quotes the key.
    return "invalid";
  }
});

let isReported = false;

function reported(problem: LicenseProblemDto, message: string): LicenseProblemDto {
  if (!isReported) {
    isReported = true;
    reportError(new Error(message), { extra: { expiresOn: problem.expiresOn } });
  }

  return problem;
}

export async function licenseState(): Promise<LicenseState> {
  const stored = await storedLicense();

  if (stored === "missing") {
    return { status: "missing" };
  }

  if (stored === "invalid") {
    return reported(
      { status: "invalid", expiresOn: null },
      "The key in LICENSE_KEY isn't valid, so the lead limit holds",
    );
  }

  const { expiresOn } = stored;
  const today = new Date().toISOString().slice(0, 10);

  return today > expiresOn
    ? reported(
        { status: "expired", expiresOn },
        "The key in LICENSE_KEY has expired, so the lead limit holds",
      )
    : { status: "valid" };
}
