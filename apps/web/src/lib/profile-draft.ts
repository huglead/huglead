import type { ProfileDraftDto } from "@huglead/shared/dtos";
import type { CompanyProfileFormValues } from "./company-profile-form";
import { suggestionNote, type SuggestionOutcome } from "./suggestion-note";

export type WrittenDraft = Extract<ProfileDraftDto, { status: "written" }>["draft"];

export type ProfileDraftRefusal = Extract<ProfileDraftDto, { status: "refused" }>["reason"];

export const draftedFields = ["description", "industry", "keyFeatures", "socialProof"] as const;

export type DraftedFields = Pick<CompanyProfileFormValues, (typeof draftedFields)[number]>;

const profileDraftRefusalText: Readonly<Record<ProfileDraftRefusal, string>> = {
  limit_reached: "You've reached today's limit. Try again tomorrow, or write it yourself.",
  not_allowed: "This needs an active plan. You can still write it yourself.",
  not_ready: "Your profile is being written already. Try again in a few minutes.",
  not_understood:
    "Your website doesn't say clearly what you sell. Describe it in a sentence or two below, then try again.",
  unavailable: "That didn't work, and nothing was changed. Try again in a few minutes.",
};

interface ProfileDraftState {
  host: string;
  isUnread: boolean;
  isWriting: boolean;
  refusal: ProfileDraftRefusal | null;
}

export function profileDraftNote({ host, isUnread, isWriting, refusal }: ProfileDraftState) {
  if (isWriting) {
    return {
      isProblem: false,
      text: `Reading ${host} and writing your profile. This can take a minute.`,
    };
  }

  if (isUnread && (refusal === null || refusal === "not_understood")) {
    return { isProblem: true, text: `We couldn't read ${host}. Describe what you sell below.` };
  }

  return refusal === null
    ? { isProblem: false, text: `Huglead can read ${host} and write this for you.` }
    : { isProblem: true, text: profileDraftRefusalText[refusal] };
}

interface WrittenDraftState {
  host: string;
  isFromWebsite: boolean;
  // Whether the description waits for "Start finding leads".
  isHeld: boolean;
  outcome: SuggestionOutcome;
}

export function writtenDraftNote({
  host,
  isFromWebsite,
  isHeld,
  outcome,
}: WrittenDraftState): string {
  const source = isFromWebsite
    ? `Written from ${host}`
    : `Huglead couldn't read ${host}, so this is written from your description`;
  const state = isHeld
    ? ". Check the description, then start finding leads below."
    : outcome.isSaved
      ? " and saved."
      : ".";
  const undo = outcome.filled === 0 ? "" : " Undo brings back what you had.";

  return suggestionNote(outcome, `${source}${state}${undo}`);
}
