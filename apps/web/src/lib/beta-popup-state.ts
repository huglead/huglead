import type { LeadUsageDto } from "@huglead/shared/dtos";
import { reachedLeadLimit } from "./lead-limit";
import { isSelfHosted } from "./self-hosted";

export type BetaPopupState = "end" | "welcome";

export function betaPopupStateOf(usage: LeadUsageDto | undefined): BetaPopupState | null {
  if (reachedLeadLimit(usage) !== null) {
    return "end";
  }

  return isSelfHosted || usage?.limit === null ? null : "welcome";
}
