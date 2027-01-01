import { httpStatus } from "@huglead/shared/constants";
import type { Context, Hono } from "hono";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import type { FakeAccount, FakePartOptions, UnipileFailure } from "./fake-unipile-part.js";

const SENT_FOLDER = "folder_sent";

interface FakeFolder {
  id: string;
  name: string;
  role?: string;
}

const FOLDERS: readonly FakeFolder[] = [
  { id: "folder_inbox", name: "Inbox", role: "INBOX" },
  { id: "folder_plain", name: "Receipts" },
  { id: "folder_drafts", name: "Drafts", role: "DRAFTS" },
  { id: SENT_FOLDER, name: "Sent", role: "SENT" },
];

const AttendeeSchema = z.strictObject({
  display_name: z.string().optional(),
  email: z.email(),
});

const SendBodySchema = z.strictObject({
  html: z.string().min(1).optional(),
  to: z.array(AttendeeSchema).min(1),
  subject: z.string().optional(),
  plain_text: z.string().optional(),
  reply_to_provider_id: z.string().min(1).optional(),
});

const EmailQuerySchema = z.strictObject({ meta_only: z.enum(["false", "true"]).optional() });

const EmailsQuerySchema = EmailQuerySchema.extend({
  before: z.iso.datetime().optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
  offset: z.string().optional(),
});

export type FakeEmail = z.infer<typeof SendBodySchema> & {
  accountId: string;
  date: string;
  id: string;
  message_id: string;
  thread_id: string;
};

export interface ArrivedEmail {
  attachments: Array<{ is_inline?: boolean; name: string }>;
  bcc: Array<{ email: string }>;
  body: string;
  body_plain: string;
  cc: Array<{ email: string }>;
  date: string | null;
  folders: string[];
  from: Array<{ display_name?: string; email: string }>;
  headers: Array<{ name: string; value: string }>;
  id: string;
  is_unread: boolean;
  message_id: string;
  object: "Email";
  reply_to: Array<{ email: string }>;
  snippet: string;
  subject: string;
  thread_id: string;
  to: Array<{ email: string }>;
}

type SentIds = Partial<Pick<FakeEmail, "id" | "message_id">>;

export class FakeMailboxes {
  public readonly folders: FakeFolder[] = [...FOLDERS];

  public readonly sent: FakeEmail[] = [];

  private readonly afterSend: Array<() => Promise<Response>> = [];

  private readonly arrived: ArrivedEmail[] = [];

  private idsInAnswer: ((email: FakeEmail) => SentIds) | null = null;

  private readonly options: FakePartOptions;

  private readonly refusals: UnipileFailure[] = [];

  public constructor(app: Hono, options: FakePartOptions) {
    this.options = options;
    app.post("/v2/:accountId/emails/send", async (c) => this.send(c));
    app.get("/v2/:accountId/emails/:emailId", (c) => this.read(c));
    app.get("/v2/:accountId/folders", (c) => this.listFolders(c));
    app.get("/v2/:accountId/folders/:folderId", (c) => this.readFolder(c));
    app.get("/v2/:accountId/folders/:folderId/emails", (c) => this.listEmails(c));
  }

  public arrive(address: string, change: Partial<ArrivedEmail>): ArrivedEmail {
    const id = randomUUID();
    const text = change.body_plain ?? "Hello";
    const email: ArrivedEmail = {
      attachments: [],
      bcc: [],
      body: `<p>${text}</p>`,
      body_plain: text,
      cc: [],
      date: new Date().toISOString(),
      folders: ["folder_inbox"],
      from: [{ email: "someone@example.com" }],
      headers: [],
      id: `email_${id}`,
      is_unread: true,
      message_id: `<${id}@elsewhere.example>`,
      object: "Email",
      reply_to: [],
      snippet: text.slice(0, 100),
      subject: "Lunch?",
      thread_id: `thread_${id}`,
      to: [{ email: address }],
      ...change,
    };
    this.arrived.push(email);

    return email;
  }

  public loseNextAnswer(answer: () => Promise<Response>): void {
    this.afterSend.push(answer);
  }

  public refuseNextSend(failure: UnipileFailure): void {
    this.refusals.push(failure);
  }

  public sentTo(address: string): FakeEmail[] {
    return this.sent.filter(({ to }) => to.some(({ email }) => email === address));
  }

  public moveTo(accountId: string, before: string): void {
    this.sent
      .filter((email) => email.accountId === before)
      .forEach((email) => Object.assign(email, { accountId }));
  }

  public keepSent(accountId: string, address: string, date = new Date()): FakeEmail {
    const id = randomUUID();
    const email = {
      accountId,
      date: date.toISOString(),
      id: `email_${id}`,
      message_id: `<${id}@mail.example>`,
      subject: "Lunch?",
      thread_id: `thread_${id}`,
      to: [{ email: address }],
    };
    this.sent.push(email);

    return email;
  }

  public answerSendsWith(ids: (email: FakeEmail) => SentIds): void {
    this.idsInAnswer = ids;
  }

  private async send(c: Context): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const body = SendBodySchema.safeParse(await c.req.json());

    if (!body.success) {
      return this.options.refuse(c, {
        status: httpStatus.BAD_REQUEST,
        type: "api/invalid_parameters",
      });
    }

    const refusal = this.refusals.shift();

    if (refusal !== undefined) {
      return this.options.refuse(c, refusal);
    }

    const { reply_to_provider_id: repliedId } = body.data;
    const replied = [...this.arrived, ...this.sent].find((other) => other.id === repliedId);

    if (repliedId !== undefined && replied === undefined) {
      return this.options.refuse(c, {
        status: httpStatus.NOT_FOUND,
        type: "provider/resource_not_found",
      });
    }

    const id = randomUUID();
    const email = {
      ...body.data,
      accountId: account.id,
      date: new Date().toISOString(),
      id: `email_${id}`,
      message_id: `<${id}@mail.example>`,
      thread_id: replied?.thread_id ?? `thread_${id}`,
    };
    this.sent.push(email);
    const lost = this.afterSend.shift();
    const { id: emailId, message_id } = email;

    return lost === undefined
      ? c.json({
          object: "EmailSent",
          ...(this.idsInAnswer?.(email) ?? { id: emailId, message_id }),
        })
      : lost();
  }

  private read(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const { meta_only: metaOnly } = EmailQuerySchema.parse(c.req.query());
    const email = this.sent.find(({ id }) => id === c.req.param("emailId"));

    if (email === undefined) {
      return this.options.refuse(c, {
        status: httpStatus.NOT_FOUND,
        type: "provider/resource_not_found",
      });
    }

    const { plain_text: text = "", ...kept } = email;

    return c.json({
      object: "Email",
      ...kept,
      body_plain: metaOnly === "true" ? "" : text,
      from: [{ email: account.name }],
      folders: [SENT_FOLDER],
    });
  }

  private folderOf({ id, ...folder }: FakeFolder, { id: accountId }: Pick<FakeAccount, "id">) {
    const inIt = this.sent.filter((email) => id === SENT_FOLDER && email.accountId === accountId);
    return { object: "EmailFolder", id, ...folder, total_count: inIt.length, unread_count: 0 };
  }

  private readFolder(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const folder = this.folders.find(({ id }) => id === c.req.param("folderId"));

    return folder === undefined
      ? this.options.refuse(c, {
          status: httpStatus.NOT_FOUND,
          type: "provider/resource_not_found",
        })
      : c.json(this.folderOf(folder, account));
  }

  private listFolders(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const folders = this.folders.map((folder) => this.folderOf(folder, account));
    return this.options.page(c, folders, "EmailFolders");
  }

  private listEmails(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const { before } = EmailsQuerySchema.parse(c.req.query());
    const emails = this.sent
      .filter(
        ({ accountId, date }) =>
          accountId === account.id &&
          c.req.param("folderId") === SENT_FOLDER &&
          (before === undefined || Date.parse(date) < Date.parse(before)),
      )
      .toSorted((left, right) => right.date.localeCompare(left.date))
      .map(({ plain_text: _body, ...email }) => ({
        object: "Email",
        ...email,
        body: "",
        body_plain: "",
        from: [{ email: account.name }],
        folders: [SENT_FOLDER],
      }));

    return this.options.page(c, emails, "Emails");
  }
}
