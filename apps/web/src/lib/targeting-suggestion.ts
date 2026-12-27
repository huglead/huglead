import type { ProductDto, TargetingDraftDto } from "@huglead/shared/dtos";
import { suggestionNote, type SuggestionOutcome } from "./suggestion-note";
import { hasTargets, storedTargeting, type Targets } from "./targeting-draft";

type RefusedDraft = Extract<TargetingDraftDto, { status: "refused" }>;

export type TargetingSuggestionRefusal = RefusedDraft["reason"];

export type TargetingSuggestion = RefusedDraft | { status: "written"; targets: Targets };

export const targetingSuggestionRefusalText: Readonly<Record<TargetingSuggestionRefusal, string>> =
  {
    limit_reached: "You've reached today's limit. Try again tomorrow, or choose yourself below.",
    not_allowed: "This needs an active plan. You can still choose yourself below.",
    not_ready: "Your profile is being written right now. Try again in a few minutes.",
    not_understood:
      "Your profile doesn't say clearly who buys from you. Add that to your company profile, then try again.",
    unavailable: "That didn't work, and nothing was changed. Try again in a few minutes.",
  };

export function filledTargetsNote(outcome: SuggestionOutcome): string {
  return suggestionNote(
    outcome,
    outcome.isSaved ? "Suggested from your profile and saved." : "Suggested from your profile.",
  );
}

export function toTargetingSuggestion(answer: TargetingDraftDto): TargetingSuggestion {
  if (answer.status === "refused") {
    return answer;
  }

  const {
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
  } = storedTargeting(answer.draft);
  const targets = {
    targetTitles,
    targetIndustries,
    targetLocations,
    targetCompanyTypes,
    targetCompanySizes,
  };

  return hasTargets(targets)
    ? { status: "written", targets }
    : { reason: "not_understood", status: "refused" };
}

export function isProfileWritten({
  description,
  offer,
}: Pick<ProductDto, "description" | "offer">): boolean {
  return description !== null || offer !== "";
}
