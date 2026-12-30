import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import type { ChipProps } from "@huglead/ui";

interface PostStatusLabel {
  color: ChipProps["color"];
  label: string;
}

export const POST_STATUS_LABELS: Readonly<
  Record<ContentPostSummaryDto["status"], PostStatusLabel>
> = {
  draft: { color: "neutral", label: "Draft" },
  out: { color: "success", label: "Posted" },
  scheduled: { color: "accent", label: "Scheduled" },
};

export const NOT_WRITTEN = "Not written";

export const WRITING = "Writing";
