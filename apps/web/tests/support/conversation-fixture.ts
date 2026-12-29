import type {
  LeadAnsweringDto,
  LeadConversationDto,
  LeadConversationMessageDto,
} from "@huglead/shared/dtos";
import type { LeadSendingFacts, PressFacts } from "../../src/lib/lead-sending";

export function conversationMessageFixture(
  message: Partial<LeadConversationMessageDto> = {},
): LeadConversationMessageDto {
  return {
    attachmentCount: 0,
    canCheck: true,
    channel: "email",
    direction: "outgoing",
    failure: null,
    id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c10",
    isAutomatic: false,
    kind: "first",
    occurredAt: "2026-12-28T12:00:00.000Z",
    pressId: "0d3a9c0e-6c51-4f39-9d5f-7f4c6f0f9a01",
    sendTo: "robin@orbit.example",
    sentFrom: null,
    state: "sent",
    subject: "Late payers",
    text: "Hi Robin",
    ...message,
  };
}

export const IDLE: PressFacts = { isSending: false, notice: null };

export const NO_PRESSES: LeadSendingFacts["presses"] = {
  direct: IDLE,
  email: IDLE,
  reply: IDLE,
  request: IDLE,
};

export function conversationFixture(
  messages: LeadConversationMessageDto[],
  answering: LeadAnsweringDto[] = [],
  connection: LeadConversationDto["connection"] = null,
): LeadConversationDto {
  return { answering, connection, messages };
}
