import type { ChipProps } from "@huglead/ui";
import type { PostOutcome } from "../../lib/content-sending";

interface PostOutcomeLabel {
  color: ChipProps["color"];
  label: string;
}

export const POST_OUTCOME_LABELS: Readonly<Record<PostOutcome, PostOutcomeLabel>> = {
  draft: { color: "neutral", label: "Draft" },
  failed: { color: "danger", label: "Didn't go out" },
  partly: { color: "warning", label: "Partly posted" },
  posted: { color: "success", label: "Posted" },
  posting: { color: "neutral", label: "Posting" },
  scheduled: { color: "accent", label: "Scheduled" },
  unsure: { color: "warning", label: "Not confirmed" },
};

export const NOT_WRITTEN = "Not written";

export const WRITING = "Writing";
