"use client";

import type { ButtonStatus } from "@huglead/ui";
import {
  type LeadSendingAction,
  type LeadSendingFacts,
  sendingAccountKinds,
  sendNotice,
} from "../lib/lead-sending";
import { mayUseSending } from "../lib/organization-pages";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { useAfterPageData } from "./useAfterPageData";
import { useCheckLeadMessage } from "./useCheckLeadMessage";
import { useConnectSending } from "./useConnectSending";
import { useLeadConversation } from "./useLeadConversation";
import { usePostLeadComment } from "./usePostLeadComment";
import { useSending } from "./useSending";
import { useSendLeadEmail } from "./useSendLeadEmail";

export interface LeadSender {
  act: (action: LeadSendingAction, onDone: () => void) => void;
  facts: LeadSendingFacts;
  statusOf: (action: Pick<LeadSendingAction, "channel" | "type">) => ButtonStatus;
}

export function useLeadSender(leadId: string): LeadSender {
  const organization = useActiveOrganization();
  const isAfterPageData = useAfterPageData();
  const ref = { leadId, organizationId: organization.id };
  const maySend = mayUseSending(organization);
  const { data } = useSending(organization.id, { enabled: isAfterPageData && maySend });
  const sending = maySend ? data : undefined;
  const conversation = useLeadConversation({ ...ref, enabled: sending?.status === "on" });
  const email = useSendLeadEmail(ref);
  const comment = usePostLeadComment(ref);
  const check = useCheckLeadMessage(ref);
  const { connect, leavingFor } = useConnectSending(organization.id);

  return {
    act: (action, onDone) => {
      if (!("seen" in action)) {
        if (action.type === "check") {
          check.mutate(action.channel, { onSuccess: onDone });
        } else if (action.type === "reconnect") {
          connect(sendingAccountKinds[action.channel]);
        }
      } else if (action.channel === "email") {
        email.send(action.seen, onDone);
      } else {
        comment.send(action.seen, onDone);
      }
    },
    facts: {
      conversation: conversation.data,
      isUnreadable: conversation.isError,
      presses: {
        email: { isSending: email.isSending, notice: sendNotice(email.error, "email") },
        reply: { isSending: comment.isSending, notice: sendNotice(comment.error, "reply") },
      },
      sending,
    },
    statusOf: ({ channel, type }) => {
      if (type === "check" && check.variables === channel && !check.isSuccess) {
        return check.status;
      }

      return type === "sending" || (type === "reconnect" && leavingFor !== null)
        ? "pending"
        : "idle";
    },
  };
}
