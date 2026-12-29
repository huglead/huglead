import { type LeadMessage, LeadMessageKind, repositories } from "@huglead/db";
import * as z from "zod";
import type { EngineMessageOf } from "../messages.js";
import { isWithOnePerson } from "../vendors/unipile-linkedin-chat.js";
import { profileAddressOf } from "./connections.js";
import { receivedText } from "./conversation.js";

const IdSchema = z.string().trim().min(1).max(1000);

const FlagSchema = z.boolean().nullish().catch(null);

export const NewMessagePayloadSchema = z.object({
  attachments: z.array(z.unknown()).catch([]),
  chat_id: IdSchema,
  id: IdSchema,
  is_deleted: FlagSchema,
  is_event: FlagSchema,
  is_hidden: FlagSchema,
  is_sender: z.boolean(),
  sender_id: IdSchema,
  text: z.string().nullish().catch(null),
  timestamp: z.iso.datetime({ offset: true }),
});

type NewMessage = z.infer<typeof NewMessagePayloadSchema>;

async function isStillTheirProfile({
  leadId,
  organizationId,
  sendTo,
}: LeadMessage): Promise<boolean> {
  const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);
  return lead !== null && profileAddressOf(lead) === sendTo;
}

async function answeredMessageOf(
  unipileAccountId: string,
  { chat_id: chatId, sender_id: personId, timestamp }: NewMessage,
): Promise<LeadMessage | null> {
  const written = await repositories.leadMessage.findWrittenTo({
    chatId,
    personId,
    unipileAccountId,
    writtenBefore: new Date(timestamp),
  });

  if (written === null || written.threadId === chatId) {
    return written;
  }

  const isTheirs = written.kind !== LeadMessageKind.request || (await isStillTheirProfile(written));

  return isTheirs && (await isWithOnePerson(unipileAccountId, chatId)) ? written : null;
}

export async function receivedMessageJobOf(
  unipileAccountId: string,
  message: NewMessage,
): Promise<EngineMessageOf<"message.received"> | null> {
  const { is_deleted: isDeleted, is_event: isEvent, is_hidden: isHidden } = message;

  if (message.is_sender || isDeleted || isEvent || isHidden) {
    return null;
  }

  const answered = await answeredMessageOf(unipileAccountId, message);

  if (answered === null) {
    return null;
  }

  const { id: leadMessageId, sendTo } = answered;
  const text = receivedText(message.text ?? "");

  return {
    type: "message.received",
    folderIds: [],
    leadMessageId,
    message: {
      attachmentCount: Math.max(message.attachments.length, text === "" ? 1 : 0),
      date: message.timestamp,
      isAutomatic: false,
      messageId: null,
      sendTo,
      sentFrom: sendTo,
      subject: null,
      text,
      threadId: message.chat_id,
      unipileMessageId: message.id,
    },
  };
}
