import type { SentFacts } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { withoutQuotes } from "../sending/conversation.js";
import { isSameAddress } from "../sending/mail-identity.js";
import {
  accountPath,
  asOneLine,
  findInList,
  type Likeness,
  likenessOfText,
  ListedDateSchema,
  ProviderIdSchema,
  type TextSearch,
  UnclearListError,
} from "./unipile-list.js";
import { callUnipile } from "./unipile.js";

const SEND_TIMEOUT_MS = time.THIRTY_SECONDS;
const ITEMS_PER_PAGE = 50;
const MAX_SENT_PAGES = 10;
const READ_PAST_PRESS_MS = time.ONE_HOUR;
const READ_PAST_PRESS_DAY_MS = 2 * time.ONE_DAY;
const SENT_ROLE = "SENT";
const DRAFTS_ROLE = "DRAFTS";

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
  date: ListedDateSchema,
  subject: z.string().nullish(),
  to: z
    .array(z.object({ email: z.string() }))
    .nullish()
    .catch(null),
});

const EmailTextSchema = z.object({ body_plain: z.string().nullish().catch(null) });

const FolderRoleSchema = z.object({ role: z.string().nullish() });

const FolderSchema = FolderRoleSchema.extend({
  id: z.string().min(1),
  total_count: z.number().catch(Number.POSITIVE_INFINITY),
});

export interface EmailToSend {
  html: string | null;
  repliesTo: string | null;
  sendTo: string;
  subject: string;
  text: string;
}

interface SentEmailSearch extends Pick<EmailToSend, "sendTo" | "subject"> {
  isListedByDate: boolean;
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
  until: Date;
  wanted: TextSearch | null;
}

interface SentFolder {
  id: string;
  total: number;
}

function factsOf(email: Partial<z.infer<typeof EmailSchema>>): SentFacts {
  return {
    messageId: email.message_id ?? null,
    sentFrom: email.from?.[0]?.email ?? null,
    threadId: email.thread_id ?? null,
    unipileMessageId: email.id ?? null,
  };
}

export async function sendEmail(
  accountId: string,
  { html, repliesTo, sendTo, subject, text }: EmailToSend,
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
        ...(html !== null && { html }),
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

function ownWords(text: string): string {
  return asOneLine(withoutQuotes(text));
}

async function readLikeness(
  accountId: string,
  emailId: string,
  wanted: TextSearch,
): Promise<Likeness> {
  const { body_plain: body } = await callUnipile(
    {
      operation: "email_text",
      method: "GET",
      path: accountPath(accountId, `/emails/${encodeURIComponent(emailId)}`),
    },
    EmailTextSchema,
  );

  return typeof body === "string" ? likenessOfText(body, wanted, ownWords) : "unclear";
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

function nearUntil({ isListedByDate, until }: SentEmailSearch): Date {
  return new Date(until.getTime() + (isListedByDate ? READ_PAST_PRESS_MS : READ_PAST_PRESS_DAY_MS));
}

async function findInFolder(
  accountId: string,
  { id: folderId, total }: SentFolder,
  search: SentEmailSearch,
  before?: Date,
): Promise<SentFacts | null> {
  const { isListedByDate, isTaken, sendTo, since, subject, wanted } = search;
  const isTooOld = ({ date }: z.infer<typeof ListedEmailSchema>) => date <= since;

  const email = await findInList(
    {
      isTooOld,
      itemSchema: ListedEmailSchema,
      itemsPerPage: ITEMS_PER_PAGE,
      maxPages: MAX_SENT_PAGES,
      oldInARow: isListedByDate ? 1 : ITEMS_PER_PAGE,
      operation: "folder_emails",
      path: accountPath(accountId, `/folders/${encodeURIComponent(folderId)}/emails`),
      query: { meta_only: "true", ...(before && { before: before.toISOString() }) },
      total,
    },
    async (listed) => {
      const { id: emailId, subject: listedSubject, to } = listed;
      const addresses = to?.map(({ email: address }) => address) ?? [];
      const isToThem = addresses.some((address) => isSameAddress(address, sendTo));
      const isToOthers = !isToThem && addresses.length > 0;

      if (isTooOld(listed) || isToOthers || (await isTaken(factsOf(listed)))) {
        return "other";
      }

      if (!isToThem || asOneLine(listedSubject ?? "") !== asOneLine(subject)) {
        const isFirstToThem = isToThem && wanted === null;
        return isFirstToThem || listed.date < nearUntil(search) ? "unclear" : "other";
      }

      if (wanted === null) {
        return "same";
      }

      return emailId ? readLikeness(accountId, emailId, wanted) : "unclear";
    },
  );

  return email === null ? null : factsOf(email);
}

export async function findSentEmail(
  accountId: string,
  search: SentEmailSearch,
): Promise<SentFacts | null> {
  const folder = await findInList(
    {
      itemSchema: FolderSchema,
      itemsPerPage: ITEMS_PER_PAGE,
      operation: "email_folders",
      path: accountPath(accountId, "/folders"),
    },
    ({ role }) => (role === SENT_ROLE ? "same" : "other"),
  );

  if (folder === null) {
    throw new Error("Unipile lists no folder for sent emails");
  }

  const sentFolder = { id: folder.id, total: folder.total_count };

  try {
    return await findInFolder(accountId, sentFolder, search);
  } catch (err) {
    const before = nearUntil(search);
    const found =
      err instanceof UnclearListError && before < new Date()
        ? await findInFolder(accountId, sentFolder, search, before)
        : null;

    if (found === null) {
      throw err;
    }

    return found;
  }
}
