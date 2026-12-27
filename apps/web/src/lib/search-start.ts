import { emails } from "@huglead/shared/constants";
import type { BetaStartDto } from "@huglead/shared/dtos";

type StartRefusal = Extract<BetaStartDto, { status: "refused" }>["reason"];

export const SEARCH_NOT_STARTED = "Your search didn't start. Try again.";

const refusalText: Readonly<Record<StartRefusal, string>> = {
  limit_reached: `We can't start another search for you right now. If that seems wrong, write to ${emails.support}.`,
  not_allowed: SEARCH_NOT_STARTED,
  not_ready: "Huglead is still reading your website. Try again in a minute.",
};

export function searchStartProblem(answer: BetaStartDto): string | null {
  return answer.status === "refused" ? refusalText[answer.reason] : null;
}
