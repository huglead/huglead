import { time } from "@huglead/shared/constants";
import type { LeadDetailsDto, LeadDraftState } from "@huglead/shared/dtos";
import type { MutationStatus } from "@tanstack/react-query";
import { WORKING_REFRESH_MS } from "./leads-view";

export interface OpenRequest {
  isRetry: boolean;
  status: MutationStatus;
}

const DRAFTING_REFRESH_MS = time.ONE_SECOND * 2;

export function leadRefreshMs({
  draft,
  status,
}: Pick<LeadDetailsDto, "draft" | "status">): number | false {
  if (draft === "drafting") {
    return DRAFTING_REFRESH_MS;
  }

  return status === "new" ? WORKING_REFRESH_MS : false;
}

export function shownDraft(
  {
    draft,
    messages,
    status,
    templateIssue,
  }: Pick<LeadDetailsDto, "draft" | "messages" | "status" | "templateIssue">,
  request: OpenRequest,
): LeadDraftState | null {
  if (status !== "ready" || templateIssue !== null) {
    return null;
  }

  if (request.isRetry && request.status === "pending") {
    return "drafting";
  }

  if (draft !== null || messages.length > 0) {
    return draft;
  }

  switch (request.status) {
    case "error":
      return "failed";
    case "idle":
    case "pending":
      return "drafting";
    case "success":
      return null;
  }
}
