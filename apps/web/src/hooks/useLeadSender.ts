"use client";

import type { ButtonStatus } from "@huglead/ui";
import {
  type LeadSendingAction,
  type LeadSendingFacts,
  sendingAccountKinds,
  sendNotice,
} from "../lib/lead-sending";
import { hasFullAccess } from "../lib/organization-pages";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { useAfterPageData } from "./useAfterPageData";
import { useCheckLeadMessage } from "./useCheckLeadMessage";
import { useConnectSending } from "./useConnectSending";
import { type LeadConversationRef, useLeadConversation } from "./useLeadConversation";
import { usePostLeadComment } from "./usePostLeadComment";
import { useRequestConnection } from "./useRequestConnection";
import { useSending } from "./useSending";
import { useSendLeadEmail } from "./useSendLeadEmail";
import { useSendLeadMessage } from "./useSendLeadMessage";

export interface LeadSender {
  act: (action: LeadSendingAction, onDone: () => void) => void;
  facts: Omit<LeadSendingFacts, "isReadingConnection">;
  lead: LeadConversationRef;
  statusOf: (action: Pick<LeadSendingAction, "channel" | "type">) => ButtonStatus;
}

export function useLeadSender(leadId: string): LeadSender {
  const organization = useActiveOrganization();
  const isAfterPageData = useAfterPageData();
  const ref = { leadId, organizationId: organization.id };
  const maySend = hasFullAccess(organization);
  const { data } = useSending(organization.id, { enabled: isAfterPageData && maySend });
  const sending = maySend ? data : undefined;
  const conversation = useLeadConversation({ ...ref, enabled: sending?.status === "on" });
  const email = useSendLeadEmail(ref);
  const comment = usePostLeadComment(ref);
  const message = useSendLeadMessage(ref);
  const request = useRequestConnection(ref);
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

        return;
      }

      switch (action.channel) {
        case "direct":
          message.send(action.seen, onDone);
          break;
        case "email":
          email.send(action.seen, onDone);
          break;
        case "reply":
          comment.send(action.seen, onDone);
          break;
        case "request":
          request.send(action.seen, onDone);
          break;
      }
    },
    facts: {
      conversation: conversation.data,
      isUnreadable: conversation.isError,
      presses: {
        direct: { isSending: message.isSending, notice: sendNotice(message.error, "direct") },
        email: { isSending: email.isSending, notice: sendNotice(email.error, "email") },
        reply: { isSending: comment.isSending, notice: sendNotice(comment.error, "reply") },
        request: { isSending: request.isSending, notice: sendNotice(request.error, "request") },
      },
      sending,
    },
    lead: ref,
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
