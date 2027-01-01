import { time } from "@huglead/shared/constants";
import type { LeadDetailsDto, LeadDraftState, LeadStatus } from "@huglead/shared/dtos";
import type { MutationStatus } from "@tanstack/react-query";
import { WORKING_REFRESH_MS } from "./leads-view";

export interface OpenRequest {
  isRetry: boolean;
  status: MutationStatus;
}

export type OpenPurpose = "company" | "message";

const RUNNING_REFRESH_MS = time.ONE_SECOND * 2;
const NOT_OPENED: ReadonlySet<LeadStatus> = new Set(["hidden", "new", "rejected"]);

type LeadToOpen = Pick<LeadDetailsDto, "sequence" | "status">;

/** A sequence writes to its leads itself, so nobody needs a draft for them. */
export function openPurposeOf(lead: LeadToOpen | undefined): OpenPurpose | null {
  if (lead === undefined || NOT_OPENED.has(lead.status)) {
    return null;
  }

  return lead.status === "ready" && lead.sequence?.isRunning !== true ? "message" : "company";
}

export function openedForOf({
  company,
  contact: { email, foundFrom },
  name,
}: Pick<LeadDetailsDto, "company" | "contact" | "name">): string {
  return JSON.stringify([company, email, foundFrom, name]);
}

export function leadRefreshMs({
  companyLookup,
  contactSearch,
  draft,
  status,
}: Pick<LeadDetailsDto, "companyLookup" | "contactSearch" | "draft" | "status">): number | false {
  if (draft === "drafting" || [companyLookup, contactSearch].includes("searching")) {
    return RUNNING_REFRESH_MS;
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
