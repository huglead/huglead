import { type AnswerableMessage, LeadMessageKind } from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { cleanUntrustedText } from "@huglead/shared/utils";
import * as z from "zod";
import type { EngineMessageOf } from "../messages.js";
import { ProviderIdSchema } from "../vendors/unipile-email.js";
import {
  addressKey,
  bareMessageId,
  isSameAddress,
  isSameCompany,
  messageIdForms,
} from "./mail-identity.js";

const MAX_TEXT_LENGTH = 10_000;
const MAX_READ_LENGTH = 2 * MAX_TEXT_LENGTH;
const MAX_FOLDERS = 10;

const AUTOMATIC_SENDER = /^(?:mailer-daemon|postmaster)@/iu;
const MESSAGE_ID = /[^\s<>,]+/gu;
const REPLY_PREFIX = /^(?:\s*re\s*:)+/iu;

const AddressSchema = z.object({ email: z.email().max(productLimits.leadEmail.MAX_LENGTH) });

const AddressesSchema = z
  .array(AddressSchema.nullable().catch(null))
  .nullish()
  .catch(null)
  .transform((list) => (list ?? []).flatMap((address) => address?.email ?? []));

const HeadersSchema = z
  .array(z.object({ name: z.string(), value: z.string() }).nullable().catch(null))
  .nullish()
  .catch(null)
  .transform((list) =>
    (list ?? []).flatMap((header) =>
      header === null ? [] : [{ name: header.name.trim().toLowerCase(), value: header.value }],
    ),
  );

const AttachmentsSchema = z
  .array(z.object({ is_inline: z.boolean().nullish().catch(null) }).catch({}))
  .nullish()
  .catch(null)
  .transform((list) => (list ?? []).filter(({ is_inline: isInline }) => isInline !== true).length);

const FolderIdsSchema = z
  .array(z.string().nullable().catch(null))
  .nullish()
  .catch(null)
  .transform((list) => (list ?? []).flatMap((folderId) => folderId ?? []));

const TextSchema = z
  .string()
  .nullish()
  .catch(null)
  .transform((text) => text ?? "");

export const NewEmailPayloadSchema = z.object({
  folder_id: z.string().nullish().catch(null),
  email: z.object({
    attachments: AttachmentsSchema,
    body_plain: TextSchema,
    cc: AddressesSchema,
    date: z.iso.datetime({ offset: true }).nullish().catch(null),
    folders: FolderIdsSchema,
    from: AddressesSchema,
    headers: HeadersSchema,
    id: ProviderIdSchema,
    message_id: ProviderIdSchema,
    reply_to: AddressesSchema,
    subject: TextSchema,
    thread_id: ProviderIdSchema,
    to: AddressesSchema,
  }),
});

type NewEmailPayload = z.infer<typeof NewEmailPayloadSchema>;

interface NewEmail extends NewEmailPayload {
  accountName: string | null;
}

type Email = NewEmailPayload["email"];

type ReceivedJob = EngineMessageOf<"message.received">;

function headerValues({ headers }: Email, name: string): string[] {
  return headers.filter((header) => header.name === name).map(({ value }) => value);
}

function namedIn(email: Email, header: string): Set<string> {
  return new Set(headerValues(email, header).flatMap((value) => value.match(MESSAGE_ID) ?? []));
}

function isAutomatic(email: Email, sentFrom: string): boolean {
  const isMarked = headerValues(email, "auto-submitted").some(
    (value) => value.split(";", 1)[0]?.trim().toLowerCase() !== "no",
  );

  return isMarked || AUTOMATIC_SENDER.test(sentFrom);
}

function comparableSubject(subject: string): string {
  return subject.replace(REPLY_PREFIX, "").replaceAll(/\s+/gu, " ").trim().toLowerCase();
}

function isNamedIn(names: ReadonlySet<string>, { messageId }: AnswerableMessage): boolean {
  return messageId !== null && names.has(bareMessageId(messageId));
}

function onlyLeadIn(messages: readonly AnswerableMessage[]): AnswerableMessage | null {
  const [first = null] = messages;
  return messages.every(({ leadId }) => leadId === first?.leadId) ? first : null;
}

function answeredMessageOf(
  email: Email,
  sentFrom: string,
  ours: readonly AnswerableMessage[],
): AnswerableMessage | null {
  const inReplyTo = namedIn(email, "in-reply-to");
  const references = new Set([...inReplyTo, ...namedIn(email, "references")]);
  const rules = [
    ({ threadId }: AnswerableMessage) => threadId !== null && threadId === email.thread_id,
    (message: AnswerableMessage) => isNamedIn(references, message),
    ({ messageId, occurredAt, sendTo, subject, threadId }: AnswerableMessage) =>
      messageId === null &&
      threadId === null &&
      isSameAddress(sendTo, sentFrom) &&
      Date.parse(email.date ?? "") > occurredAt.getTime() &&
      comparableSubject(subject ?? "") === comparableSubject(email.subject),
  ];
  const answers =
    rules.map((isAnswered) => ours.filter(isAnswered)).find(({ length }) => length > 0) ?? [];

  return (
    onlyLeadIn(answers) ?? onlyLeadIn(answers.filter((message) => isNamedIn(inReplyTo, message)))
  );
}

function ownAddressesOf(
  accountName: string | null,
  ours: readonly AnswerableMessage[],
): Set<string> {
  const names = ours.flatMap(({ sendingAccount, sentFrom }) => [
    sentFrom,
    sendingAccount?.name,
    sendingAccount?.providerUserId,
  ]);

  return new Set(
    [accountName, ...names].flatMap((name) =>
      name?.includes("@") === true ? [addressKey(name)] : [],
    ),
  );
}

function isFromTheirSide(
  email: Email,
  sentFrom: string,
  sentToLead: readonly AnswerableMessage[],
  ownAddresses: ReadonlySet<string>,
): boolean {
  const isLead = (address: string) =>
    sentToLead.some(
      ({ kind, sendTo }) => kind === LeadMessageKind.first && isSameAddress(sendTo, address),
    );

  if (isLead(sentFrom)) {
    return true;
  }

  const readers = [...email.to, ...email.cc];
  const answered = [...namedIn(email, "in-reply-to")];
  const ourIds = new Set(sentToLead.flatMap(({ messageId }) => messageIdForms(messageId)));
  const isToOurEmail = answered.length > 0 && answered.every((id) => ourIds.has(id));

  return (
    readers.some((address) => ownAddresses.has(addressKey(address))) &&
    ![...ownAddresses].some((own) => isSameCompany(own, sentFrom)) &&
    (isToOurEmail || readers.some(isLead))
  );
}

export function receivedJobOf(
  { accountName, email, folder_id: folderId }: NewEmail,
  ours: readonly AnswerableMessage[],
): ReceivedJob | null {
  const [sentFrom] = email.from;
  const ownAddresses = ownAddressesOf(accountName, ours);
  const isOwn = (address: string) => ownAddresses.has(addressKey(address));

  if (sentFrom === undefined || isOwn(sentFrom)) {
    return null;
  }

  const answered = answeredMessageOf(email, sentFrom, ours);
  const sentToLead = ours.filter(({ leadId }) => leadId === answered?.leadId);

  if (answered === null || !isFromTheirSide(email, sentFrom, sentToLead, ownAddresses)) {
    return null;
  }

  return {
    type: "message.received",
    folderIds: [...new Set([folderId ?? [], email.folders].flat())].slice(0, MAX_FOLDERS),
    leadMessageId: answered.id,
    message: {
      attachmentCount: email.attachments,
      date: email.date ?? null,
      isAutomatic: isAutomatic(email, sentFrom),
      messageId: email.message_id ?? null,
      sendTo: email.reply_to.find((address) => !isOwn(address)) ?? sentFrom,
      sentFrom,
      subject: cleanUntrustedText(email.subject.slice(0, 1000), 1000),
      text: cleanUntrustedText(email.body_plain.slice(0, MAX_READ_LENGTH), MAX_TEXT_LENGTH),
      threadId: email.thread_id ?? null,
      unipileMessageId: email.id ?? null,
    },
  };
}
