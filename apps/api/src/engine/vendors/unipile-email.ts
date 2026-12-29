import type { SentFacts } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { isSameAddress } from "../sending/mail-identity.js";
import {
  accountPath,
  asOneLine,
  findInList,
  ListedDateSchema,
  ProviderIdSchema,
} from "./unipile-list.js";
import { callUnipile } from "./unipile.js";

const SEND_TIMEOUT_MS = time.THIRTY_SECONDS;
const ITEMS_PER_PAGE = 50;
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

const FolderRoleSchema = z.object({ role: z.string().nullish() });

const FolderSchema = FolderRoleSchema.extend({
  id: z.string().min(1),
  total_count: z.number().catch(Number.POSITIVE_INFINITY),
});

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
      itemsPerPage: ITEMS_PER_PAGE,
      operation: "email_folders",
      path: accountPath(accountId, "/folders"),
    },
    ({ role }) => (role === SENT_ROLE ? "same" : "other"),
  );

  if (folder === null) {
    throw new Error("Unipile lists no folder for sent emails");
  }

  const isTooOld = ({ date }: z.infer<typeof ListedEmailSchema>) => date <= since;

  const email = await findInList(
    {
      isTooOld,
      itemSchema: ListedEmailSchema,
      itemsPerPage: ITEMS_PER_PAGE,
      operation: "folder_emails",
      path: accountPath(accountId, `/folders/${encodeURIComponent(folder.id)}/emails`),
      query: { meta_only: "true" },
      total: folder.total_count,
    },
    async (listed) => {
      const { subject: listedSubject, to } = listed;
      const addresses = to?.map(({ email: address }) => address) ?? [];
      const isToThem = addresses.some((address) => isSameAddress(address, sendTo));
      const isToOthers = !isToThem && addresses.length > 0;

      if (isTooOld(listed) || isToOthers || (await isTaken(factsOf(listed)))) {
        return "other";
      }

      return isToThem && asOneLine(listedSubject ?? "") === asOneLine(subject) ? "same" : "unclear";
    },
  );

  return email === null ? null : factsOf(email);
}
