import { type LeadMessage, LeadMessageKind, MessageChannel, repositories } from "@huglead/db";
import * as z from "zod";
import type { EngineMessageOf } from "../messages.js";
import { isWithOnePerson } from "../vendors/unipile-linkedin-chat.js";
import { profileAddressOf } from "./connections.js";
import { receivedText } from "./conversation.js";
import { reachedLeadOf } from "./reached-lead.js";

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
}: Pick<LeadMessage, "leadId" | "organizationId" | "sendTo">): Promise<boolean> {
  const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);
  return lead !== null && profileAddressOf(lead) === sendTo;
}

async function isAnswerTo(
  written: LeadMessage,
  unipileAccountId: string,
  chatId: string,
): Promise<boolean> {
  return (
    written.threadId === chatId ||
    ((written.kind !== LeadMessageKind.request || (await isStillTheirProfile(written))) &&
      (await isWithOnePerson(unipileAccountId, chatId)))
  );
}

type AnsweredBy = Pick<EngineMessageOf<"message.received">, "leadMessageId" | "reached">;

interface FromLead extends AnsweredBy {
  profile: string;
}

async function writtenByLead(
  unipileAccountId: string,
  { chat_id: chatId, sender_id: personId, timestamp }: NewMessage,
): Promise<FromLead | null> {
  const writtenAt = new Date(timestamp);
  const written = await repositories.leadMessage.findWrittenTo({
    chatId,
    personId,
    unipileAccountId,
    writtenBefore: writtenAt,
  });

  if (written !== null && (await isAnswerTo(written, unipileAccountId, chatId))) {
    return { leadMessageId: written.id, profile: written.sendTo };
  }

  const from = { personId };
  const reached = await reachedLeadOf(from, { unipileAccountId, writtenAt });
  const profile = reached?.personAddress ?? null;

  if (reached === null || profile === null || !(await isWithOnePerson(unipileAccountId, chatId))) {
    return null;
  }

  const { sendingAccountId } = reached;

  return {
    leadMessageId: null,
    profile,
    reached: { channel: MessageChannel.direct, from, sendingAccountId },
  };
}

/** For an answer to what the member sent for a sequence that somebody else sends by now. */
async function answeredJobOf(
  unipileAccountId: string,
  { chat_id: chatId, sender_id: personId, timestamp: writtenAt }: NewMessage,
): Promise<EngineMessageOf<"message.answered"> | null> {
  const written = await repositories.leadMessage.findHandedOver({
    personId,
    unipileAccountId,
    writtenBefore: new Date(writtenAt),
  });

  return written !== null && (await isAnswerTo(written, unipileAccountId, chatId))
    ? {
        type: "message.answered",
        folderIds: [],
        isFromLead: true,
        leadMessageId: written.id,
        unipileAccountId,
        writtenAt,
      }
    : null;
}

export async function receivedMessageJobOf(
  unipileAccountId: string,
  message: NewMessage,
): Promise<EngineMessageOf<"message.answered" | "message.received"> | null> {
  const { is_deleted: isDeleted, is_event: isEvent, is_hidden: isHidden } = message;

  if (message.is_sender || isDeleted || isEvent || isHidden) {
    return null;
  }

  const fromLead = await writtenByLead(unipileAccountId, message);

  if (fromLead === null) {
    return answeredJobOf(unipileAccountId, message);
  }

  const { profile, ...answered } = fromLead;
  const text = receivedText(message.text ?? "");

  return {
    type: "message.received",
    ...answered,
    folderIds: [],
    message: {
      attachmentCount: Math.max(message.attachments.length, text === "" ? 1 : 0),
      date: message.timestamp,
      isAutomatic: false,
      messageId: null,
      sendTo: profile,
      sentFrom: profile,
      subject: null,
      text,
      threadId: message.chat_id,
      unipileMessageId: message.id,
    },
  };
}
