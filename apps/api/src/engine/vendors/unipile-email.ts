import type { ProviderIds } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { callUnipile } from "./unipile.js";

const SEND_TIMEOUT_MS = time.THIRTY_SECONDS;
const ITEMS_PER_PAGE = 50;
const MAX_PAGES = 5;
const SENT_ROLE = "SENT";
const UNCACHED = { "Cache-Control": "no-cache" };

const ProviderIdSchema = z.string().trim().min(1).max(1000).nullish().catch(null);

const EmailSentSchema = z.object({
  object: z.literal("EmailSent"),
  id: ProviderIdSchema,
  message_id: ProviderIdSchema,
});

const EmailSchema = z.object({
  id: ProviderIdSchema,
  message_id: ProviderIdSchema,
  thread_id: ProviderIdSchema,
});

const ListedEmailSchema = EmailSchema.extend({
  date: z.iso.datetime({ offset: true }).transform((date) => new Date(date)),
  subject: z.string().nullish(),
  to: z.array(z.object({ email: z.string() })).nullish(),
});

const FolderSchema = z.object({ id: z.string().min(1), role: z.string().nullish() });

export interface EmailToSend {
  sendTo: string;
  subject: string;
  text: string;
}

interface SentEmailSearch extends Pick<EmailToSend, "sendTo" | "subject"> {
  since: Date;
}

interface ListInput<T> {
  itemSchema: z.ZodType<T>;
  operation: string;
  path: string;
  query?: Readonly<Record<string, string>>;
}

function accountPath(accountId: string, path: string): string {
  return `/${encodeURIComponent(accountId)}${path}`;
}

function idsOf({ id, message_id: messageId, thread_id: threadId }: z.infer<typeof EmailSchema>) {
  return {
    messageId: messageId ?? null,
    threadId: threadId ?? null,
    unipileMessageId: id ?? null,
  };
}

function asOneLine(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ");
}

function isSameAddress(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

async function findInList<T>(
  { itemSchema, operation, path, query }: ListInput<T>,
  isWanted: (item: T) => boolean,
): Promise<T | null> {
  const pageSchema = z.object({ data: z.array(itemSchema), next_cursor: z.string().nullish() });
  let cursor: string | null = null;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ ...query, limit: String(ITEMS_PER_PAGE) });

    if (cursor !== null) {
      params.set("cursor", cursor);
    }

    const answer: z.infer<typeof pageSchema> = await callUnipile(
      { headers: UNCACHED, method: "GET", operation, path: `${path}?${params.toString()}` },
      pageSchema,
    );
    const found = answer.data.find(isWanted);

    if (found !== undefined || !answer.next_cursor) {
      return found ?? null;
    }

    cursor = answer.next_cursor;
  }

  throw new Error(`Unipile ${operation} has too many pages to search`);
}

export async function sendEmail(
  accountId: string,
  { sendTo, subject, text }: EmailToSend,
): Promise<ProviderIds> {
  const sent = await callUnipile(
    {
      operation: "email_send",
      method: "POST",
      path: accountPath(accountId, "/emails/send"),
      body: { to: [{ email: sendTo }], subject, plain_text: text },
      timeoutMs: SEND_TIMEOUT_MS,
    },
    EmailSentSchema,
  );

  return idsOf(sent);
}

export async function readEmailIds(accountId: string, emailId: string): Promise<ProviderIds> {
  const email = await callUnipile(
    {
      operation: "email",
      method: "GET",
      path: accountPath(accountId, `/emails/${encodeURIComponent(emailId)}?meta_only=true`),
    },
    EmailSchema,
  );

  return idsOf(email);
}

export async function findSentEmail(
  accountId: string,
  { sendTo, since, subject }: SentEmailSearch,
): Promise<ProviderIds | null> {
  const folder = await findInList(
    {
      itemSchema: FolderSchema,
      operation: "email_folders",
      path: accountPath(accountId, "/folders"),
    },
    ({ role }) => role === SENT_ROLE,
  );

  if (folder === null) {
    throw new Error("Unipile lists no folder for sent emails");
  }

  const email = await findInList(
    {
      itemSchema: ListedEmailSchema,
      operation: "folder_emails",
      path: accountPath(accountId, `/folders/${encodeURIComponent(folder.id)}/emails`),
      query: { after: since.toISOString(), meta_only: "true" },
    },
    ({ date, subject: listedSubject, to }) => {
      if (date <= since || asOneLine(listedSubject ?? "") !== asOneLine(subject)) {
        return false;
      }

      if (!to) {
        throw new Error("Unipile lists a sent email without saying who got it");
      }

      return to.some(({ email: address }) => isSameAddress(address, sendTo));
    },
  );

  return email === null ? null : idsOf(email);
}
