import type { SentFacts } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { isSameAddress } from "../sending/mail-identity.js";
import { callUnipile } from "./unipile.js";

const SEND_TIMEOUT_MS = time.THIRTY_SECONDS;
const ITEMS_PER_PAGE = 50;
const MAX_PAGES = 5;
const SENT_ROLE = "SENT";
const DRAFTS_ROLE = "DRAFTS";
const UNCACHED = { "Cache-Control": "no-cache" };

export const ProviderIdSchema = z.string().trim().min(1).max(1000).nullish().catch(null);

const EmailSentSchema = z.object({
  object: z.literal("EmailSent"),
  id: ProviderIdSchema,
  message_id: ProviderIdSchema,
});

const EmailSchema = z.object({
  id: ProviderIdSchema,
  message_id: ProviderIdSchema,
  thread_id: ProviderIdSchema,
  from: z
    .array(z.object({ email: z.email() }))
    .nullish()
    .catch(null),
});

const ListedEmailSchema = EmailSchema.extend({
  date: z.iso.datetime({ offset: true }).transform((date) => new Date(date)),
  subject: z.string().nullish(),
  to: z.array(z.object({ email: z.string() })).nullish(),
});

const FolderRoleSchema = z.object({ role: z.string().nullish() });

const FolderSchema = FolderRoleSchema.extend({ id: z.string().min(1) });

export interface EmailToSend {
  repliesTo: string | null;
  sendTo: string;
  subject: string;
  text: string;
}

interface SentEmailSearch extends Pick<EmailToSend, "sendTo" | "subject"> {
  isTaken: (facts: SentFacts) => Promise<boolean>;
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

function factsOf(email: Partial<z.infer<typeof EmailSchema>>): SentFacts {
  return {
    messageId: email.message_id ?? null,
    sentFrom: email.from?.[0]?.email ?? null,
    threadId: email.thread_id ?? null,
    unipileMessageId: email.id ?? null,
  };
}

function asOneLine(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ");
}

async function findInList<T>(
  { itemSchema, operation, path, query }: ListInput<T>,
  isWanted: (item: T) => Promise<boolean> | boolean,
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

    for (const item of answer.data) {
      if (await isWanted(item)) {
        return item;
      }
    }

    if (!answer.next_cursor) {
      return null;
    }

    cursor = answer.next_cursor;
  }

  throw new Error(`Unipile ${operation} has too many pages to search`);
}

export async function sendEmail(
  accountId: string,
  { repliesTo, sendTo, subject, text }: EmailToSend,
): Promise<SentFacts> {
  const sent = await callUnipile(
    {
      operation: "email_send",
      method: "POST",
      path: accountPath(accountId, "/emails/send"),
      body: {
        to: [{ email: sendTo }],
        subject,
        plain_text: text,
        ...(repliesTo !== null && { reply_to_provider_id: repliesTo }),
      },
      timeoutMs: SEND_TIMEOUT_MS,
    },
    EmailSentSchema,
  );

  return factsOf(sent);
}

export async function readEmailFacts(accountId: string, emailId: string): Promise<SentFacts> {
  const email = await callUnipile(
    {
      operation: "email",
      method: "GET",
      path: accountPath(accountId, `/emails/${encodeURIComponent(emailId)}?meta_only=true`),
    },
    EmailSchema,
  );

  return factsOf(email);
}

export async function isFolderOfOwnMail(accountId: string, folderId: string): Promise<boolean> {
  const { role } = await callUnipile(
    {
      operation: "email_folder",
      method: "GET",
      path: accountPath(accountId, `/folders/${encodeURIComponent(folderId)}`),
    },
    FolderRoleSchema,
  );

  return role === SENT_ROLE || role === DRAFTS_ROLE;
}

export async function findSentEmail(
  accountId: string,
  { isTaken, sendTo, since, subject }: SentEmailSearch,
): Promise<SentFacts | null> {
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
    async (listed) => {
      const { date, subject: listedSubject, to } = listed;

      if (date <= since || asOneLine(listedSubject ?? "") !== asOneLine(subject)) {
        return false;
      }

      if (!to) {
        throw new Error("Unipile lists a sent email without saying who got it");
      }

      return (
        to.some(({ email: address }) => isSameAddress(address, sendTo)) &&
        !(await isTaken(factsOf(listed)))
      );
    },
  );

  return email === null ? null : factsOf(email);
}
