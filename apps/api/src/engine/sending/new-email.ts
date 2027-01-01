import {
  type AnswerableMessage,
  type AnswerSearch,
  MessageChannel,
  repositories,
} from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { cleanUntrustedText } from "@huglead/shared/utils";
import * as z from "zod";
import type { EngineMessageOf } from "../messages.js";
import { ProviderIdSchema } from "../vendors/unipile-list.js";
import { receivedIdOf, receivedText } from "./conversation.js";
import {
  addressKey,
  bareMessageId,
  isSameAddress,
  isSameCompany,
  messageIdForms,
} from "./mail-identity.js";
import { reachedLeadOf } from "./reached-lead.js";
import { isContact } from "./settle-sent.js";

const MAX_FOLDERS = 10;
const MAX_SUBJECT_LENGTH = 1000;
const MAX_READ_SUBJECT_LENGTH = 2 * MAX_SUBJECT_LENGTH;

const AUTOMATIC_SENDER = /^(?:mailer-daemon|postmaster)@/iu;
const MESSAGE_ID = /[^\s<>,]+/gu;
const REPLY_PREFIX = /^(?:\s*re\s*:)+/iu;
/** How mail programs around the world start the subject of an answer or of a forwarded email. */
const ABOUT_ANOTHER_EMAIL =
  /^\s*(?:re|aw|antw|antwort|sv|vs|ref|res|rif|odp|ynt|fwd?|wg|tr|rv|enc)\s*(?:\[\d+\]\s*)?[:：]/iu;
const SENT_TO_MANY = /^\s*(?:bulk|junk|list)\s*$/iu;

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

type AnsweredJob = EngineMessageOf<"message.answered">;
type ReceivedJob = EngineMessageOf<"message.received">;

function headerValues({ headers }: Email, name: string): string[] {
  return headers.filter((header) => header.name === name).map(({ value }) => value);
}

function namedIn(email: Email, header: string): Set<string> {
  return new Set(headerValues(email, header).flatMap((value) => value.match(MESSAGE_ID) ?? []));
}

function referencesIn(email: Email): Set<string> {
  return new Set([...namedIn(email, "in-reply-to"), ...namedIn(email, "references")]);
}

function answerSearchOf({ email }: NewEmailPayload): Omit<AnswerSearch, "unipileAccountId"> {
  return {
    messageIds: [...referencesIn(email)].flatMap(messageIdForms),
    sendTo: addressKey(email.from[0] ?? ""),
    threadId: email.thread_id ?? null,
  };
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

function isToOneLead(messages: readonly AnswerableMessage[]): boolean {
  return new Set(messages.map(({ leadId }) => leadId)).size === 1;
}

function answeredMessageOf(
  email: Email,
  sentFrom: string,
  ours: readonly AnswerableMessage[],
): AnswerableMessage | null {
  const inReplyTo = namedIn(email, "in-reply-to");
  const references = referencesIn(email);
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
  const isNamed = (message: AnswerableMessage) => isNamedIn(inReplyTo, message);
  const toOneLead = [answers, answers.filter(isNamed)].find(isToOneLead) ?? [];
  const named = ours.filter(
    (message) => message.leadId === toOneLead[0]?.leadId && isNamed(message),
  );
  const candidates = named.length > 0 ? named : toOneLead;
  const isBefore = ({ occurredAt }: AnswerableMessage) =>
    email.date == null || occurredAt.getTime() < Date.parse(email.date);

  return candidates.find(isBefore) ?? candidates[0] ?? null;
}

function addressesIn(names: ReadonlyArray<string | null>): Set<string> {
  return new Set(names.flatMap((name) => (name?.includes("@") === true ? [addressKey(name)] : [])));
}

function ownAddressesOf(
  accountName: string | null,
  ours: readonly AnswerableMessage[],
): Set<string> {
  const names = ours.flatMap((message) => [
    message.accountName,
    message.accountUserId,
    message.sentFrom,
  ]);

  return addressesIn([accountName, ...names]);
}

function isFromTheirSide(
  email: Email,
  sentFrom: string,
  sentToLead: readonly AnswerableMessage[],
  ownAddresses: ReadonlySet<string>,
): boolean {
  const isLead = (address: string) =>
    sentToLead.some((message) => isContact(message) && isSameAddress(message.sendTo, address));

  if (isLead(sentFrom)) {
    return true;
  }

  const readers = [...email.to, ...email.cc];
  const answered = [...namedIn(email, "in-reply-to")];
  const ourIds = new Set(sentToLead.flatMap(({ messageId }) => messageIdForms(messageId)));
  const isToOurEmail = answered.length > 0 && answered.every((id) => ourIds.has(id));
  const isWrittenTo = sentToLead.some(
    ({ sendTo }) => isSameAddress(sendTo, sentFrom) || isSameCompany(sendTo, sentFrom),
  );

  return (
    readers.some((address) => ownAddresses.has(addressKey(address))) &&
    ![...ownAddresses].some((own) => isSameCompany(own, sentFrom)) &&
    (readers.some(isLead) || (isToOurEmail && isWrittenTo))
  );
}

function folderIdsOf({ email, folder_id: folderId }: NewEmail): string[] {
  return [...new Set([folderId ?? [], email.folders].flat())].slice(0, MAX_FOLDERS);
}

function jobOf(
  arrived: NewEmail,
  sentFrom: string,
  ownAddresses: ReadonlySet<string>,
): Omit<ReceivedJob, "leadMessageId"> {
  const { email } = arrived;

  return {
    type: "message.received",
    folderIds: folderIdsOf(arrived),
    message: {
      attachmentCount: email.attachments,
      date: email.date ?? null,
      isAutomatic: isAutomatic(email, sentFrom),
      messageId: email.message_id ?? null,
      sendTo: email.reply_to.find((address) => !ownAddresses.has(addressKey(address))) ?? sentFrom,
      sentFrom,
      subject: cleanUntrustedText(
        email.subject.slice(0, MAX_READ_SUBJECT_LENGTH),
        MAX_SUBJECT_LENGTH,
      ),
      text: receivedText(email.body_plain),
      threadId: email.thread_id ?? null,
      unipileMessageId: email.id ?? null,
    },
  };
}

interface AnswerFromLead {
  answered: AnswerableMessage;
  ownAddresses: ReadonlySet<string>;
  sentFrom: string;
}

function answerFromLead(
  { accountName, email }: NewEmail,
  ours: readonly AnswerableMessage[],
): AnswerFromLead | null {
  const [sentFrom] = email.from;
  const ownAddresses = ownAddressesOf(accountName, ours);

  if (sentFrom === undefined || ownAddresses.has(addressKey(sentFrom))) {
    return null;
  }

  const answered = answeredMessageOf(email, sentFrom, ours);
  const sentToLead = ours.filter(({ leadId }) => leadId === answered?.leadId);

  return answered !== null && isFromTheirSide(email, sentFrom, sentToLead, ownAddresses)
    ? { answered, ownAddresses, sentFrom }
    : null;
}

export function receivedJobOf(
  arrived: NewEmail,
  ours: readonly AnswerableMessage[],
): ReceivedJob | null {
  const answer = answerFromLead(arrived, ours);

  if (answer === null) {
    return null;
  }

  const { answered, ownAddresses, sentFrom } = answer;
  const { id: leadMessageId, leadId, takenOverBy: sendingAccountId } = answered;

  return {
    ...jobOf(arrived, sentFrom, ownAddresses),
    leadMessageId,
    ...(sendingAccountId !== null && {
      reached: { channel: MessageChannel.email, from: { leadId }, sendingAccountId },
    }),
  };
}

/** For an answer to what the member sent for a sequence that somebody else sends by now. */
function answeredJobOf(
  unipileAccountId: string,
  arrived: NewEmail,
  ours: readonly AnswerableMessage[],
): AnsweredJob | null {
  const handedOver = ours.filter(({ isHandedOver }) => isHandedOver);
  const answer = answerFromLead(arrived, handedOver);

  if (answer === null || isAutomatic(arrived.email, answer.sentFrom)) {
    return null;
  }

  const { answered, sentFrom } = answer;

  return {
    type: "message.answered",
    folderIds: folderIdsOf(arrived),
    isFromLead: isSameAddress(sentFrom, answered.sendTo),
    leadMessageId: answered.id,
    unipileAccountId,
    writtenAt: arrived.email.date ?? null,
  };
}

/** Whether somebody wrote this out of the blue: not under any other email, and not to a list. */
function isFresh(email: Email, sentFrom: string): boolean {
  const isUnderAnother =
    ["in-reply-to", "references"].some((name) => headerValues(email, name).length > 0) ||
    ABOUT_ANOTHER_EMAIL.test(email.subject);
  const isToMany =
    ["list-id", "list-unsubscribe"].some((name) => headerValues(email, name).length > 0) ||
    headerValues(email, "precedence").some((value) => SENT_TO_MANY.test(value));

  return !isUnderAnother && !isToMany && !isAutomatic(email, sentFrom);
}

/** An email to the owner of a mailbox that answers none, from somebody their sequence emailed. */
async function freshJobOf(
  unipileAccountId: string,
  arrived: NewEmail,
): Promise<ReceivedJob | null> {
  const { accountName, email } = arrived;
  const [sentFrom, ...others] = email.from;

  if (
    sentFrom === undefined ||
    others.length > 0 ||
    email.date == null ||
    !isFresh(email, sentFrom)
  ) {
    return null;
  }

  const account = await repositories.sendingAccount.findByUnipileAccountId(unipileAccountId);

  if (account === null) {
    return null;
  }

  const ownAddresses = addressesIn([accountName, account.name, account.providerUserId]);
  const isToOwner = email.to.some((address) => ownAddresses.has(addressKey(address)));

  if (!isToOwner || ownAddresses.has(addressKey(sentFrom))) {
    return null;
  }

  const from = { emailAddress: addressKey(sentFrom) };
  const reached = await reachedLeadOf(from, { unipileAccountId, writtenAt: new Date(email.date) });

  return reached === null
    ? null
    : {
        ...jobOf(arrived, sentFrom, ownAddresses),
        leadMessageId: null,
        reached: {
          channel: MessageChannel.email,
          from,
          sendingAccountId: reached.sendingAccountId,
        },
      };
}

/**
 * What an email may answer so that it is kept: everything this mailbox sent, and what the member
 * sent from an earlier one, as far as `reachedLeadOf` lets a lead's answer to that in.
 */
async function answerableIn(
  unipileAccountId: string,
  { email: { date } }: NewEmailPayload,
  ours: readonly AnswerableMessage[],
): Promise<AnswerableMessage[]> {
  const writtenAt = date == null ? new Date() : new Date(date);
  const elsewhere = ours.flatMap(({ leadId, takenOverBy }) => (takenOverBy === null ? [] : leadId));
  const reached = new Set<string>();

  for (const leadId of new Set(elsewhere)) {
    if ((await reachedLeadOf({ leadId }, { unipileAccountId, writtenAt })) !== null) {
      reached.add(leadId);
    }
  }

  return ours.filter(({ leadId, takenOverBy }) => takenOverBy === null || reached.has(leadId));
}

/**
 * An email arrives again with another id when the member files it in another folder, and an answer
 * by hand needs that id. If Huglead kept the email, it may have ended the sequence that let it in.
 */
async function saveMoved(
  unipileAccountId: string,
  { id, message_id: messageId }: Email,
): Promise<void> {
  if (id == null || messageId == null) {
    return;
  }

  const account = await repositories.sendingAccount.findByUnipileAccountId(unipileAccountId);

  if (account !== null) {
    await repositories.leadMessage.saveMovedId(receivedIdOf(account, bareMessageId(messageId)), id);
  }
}

export async function receivedEmailJobOf(
  unipileAccountId: string,
  arrived: NewEmail,
): Promise<AnsweredJob | ReceivedJob | null> {
  const ours = await repositories.leadMessage.listAnswerable({
    ...answerSearchOf(arrived),
    unipileAccountId,
  });
  const job =
    receivedJobOf(arrived, await answerableIn(unipileAccountId, arrived, ours)) ??
    answeredJobOf(unipileAccountId, arrived, ours) ??
    (await freshJobOf(unipileAccountId, arrived));

  if (job?.type !== "message.received") {
    await saveMoved(unipileAccountId, arrived.email);
  }

  return job;
}
