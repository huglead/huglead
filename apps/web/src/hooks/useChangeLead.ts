"use client";

import type {
  LeadDetailsDto,
  MarkLeadSentBody,
  RejectLeadBody,
  SettableLeadStatus,
} from "@huglead/shared/dtos";
import type { ButtonStatus } from "@huglead/ui";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLeadMutation } from "./useLeadMutation";

export interface LeadRef {
  leadId: string;
  onChanged: (lead: LeadDetailsDto) => void;
  organizationId: string;
}

export type LeadChange =
  | { rejection: RejectLeadBody; type: "reject" }
  | { status: SettableLeadStatus; type: "set_status" }
  | { type: "undo_rejection" }
  | { message: MarkLeadSentBody; type: "mark_sent" }
  | { type: "undo_sent" };

const FAILURES: Record<LeadChange["type"], string> = {
  mark_sent: "Failed to mark the lead as sent",
  reject: "Failed to reject the lead",
  set_status: "Couldn't change the status. Please try again.",
  undo_rejection: "Failed to undo the rejection",
  undo_sent: "Failed to undo the sent mark",
};

export function useChangeLead({ leadId, onChanged, organizationId }: LeadRef) {
  const apiClient = useApiClient();
  const lead = apiClient.api.organizations[":organizationId"].leads[":leadId"];
  const param = { leadId, organizationId };

  const request = async (change: LeadChange) => {
    switch (change.type) {
      case "mark_sent":
        return lead.sent.$put({ json: change.message, param });
      case "undo_sent":
        return lead.sent.$delete({ param });
      case "reject":
        return lead.rejection.$put({ json: change.rejection, param });
      case "set_status":
        return lead.status.$put({ json: { status: change.status }, param });
      case "undo_rejection":
        return lead.rejection.$delete({ param });
    }
  };

  const mutation = useLeadMutation<LeadChange>({
    leadId,
    mutationFn: async (change) => {
      const body = await unwrapJson(() => request(change), FAILURES[change.type]);
      return body.data;
    },
    onChanged,
    organizationId,
  });

  return {
    change: mutation.mutate,
    pendingRejection:
      mutation.isPending && mutation.variables.type === "reject"
        ? mutation.variables.rejection
        : undefined,
    statusOf: (type: LeadChange["type"]): ButtonStatus => {
      if (mutation.variables?.type !== type) {
        return "idle";
      }

      return mutation.isPending ? "pending" : mutation.isError ? "error" : "idle";
    },
  };
}

export type ChangeLead = ReturnType<typeof useChangeLead>;
