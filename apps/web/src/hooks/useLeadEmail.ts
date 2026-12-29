"use client";

import type { ButtonStatus } from "@huglead/ui";
import { type LeadEmailAction, type LeadEmailFacts, sendNotice } from "../lib/lead-email";
import { mayUseSending } from "../lib/organization-pages";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { useAfterPageData } from "./useAfterPageData";
import { useCheckLeadEmail } from "./useCheckLeadEmail";
import { useConnectSending } from "./useConnectSending";
import { useLeadConversation } from "./useLeadConversation";
import { useSending } from "./useSending";
import { useSendLeadEmail } from "./useSendLeadEmail";

export interface LeadEmail {
  act: (action: LeadEmailAction, onDone: () => void) => void;
  facts: LeadEmailFacts;
  statusOf: (type: LeadEmailAction["type"]) => ButtonStatus;
}

export function useLeadEmail(leadId: string): LeadEmail {
  const organization = useActiveOrganization();
  const isAfterPageData = useAfterPageData();
  const ref = { leadId, organizationId: organization.id };
  const maySend = mayUseSending(organization);
  const { data } = useSending(organization.id, { enabled: isAfterPageData && maySend });
  const sending = maySend ? data : undefined;
  const conversation = useLeadConversation({ ...ref, enabled: sending?.status === "on" });
  const { error, isSending, send } = useSendLeadEmail(ref);
  const check = useCheckLeadEmail(ref);
  const { connect, leavingFor } = useConnectSending(organization.id);

  return {
    act: (action, onDone) => {
      if ("seen" in action) {
        send(action.seen, onDone);
      } else if (action.type === "check") {
        check.mutate(undefined, { onSuccess: onDone });
      } else if (action.type === "reconnect") {
        connect("email");
      }
    },
    facts: {
      conversation: conversation.data,
      isSending,
      isUnreadable: conversation.isError,
      notice: sendNotice(error),
      sending,
    },
    statusOf: (type) => {
      if (type === "check" && !check.isSuccess) {
        return check.status;
      }

      return type === "sending" || (type === "reconnect" && leavingFor !== null)
        ? "pending"
        : "idle";
    },
  };
}
