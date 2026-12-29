import { httpStatus } from "@huglead/shared/constants";
import type { Context, Hono } from "hono";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import type { FakeAccount, UnipileFailure } from "./fake-unipile.js";

const FOLDERS = [
  { id: "folder_inbox", name: "Inbox", role: "INBOX" },
  { id: "folder_plain", name: "Receipts" },
  { id: "folder_sent", name: "Sent", role: "SENT" },
];
const DEFAULT_PAGE = 20;

const AttendeeSchema = z.strictObject({
  display_name: z.string().optional(),
  email: z.email(),
});

const SendBodySchema = z.strictObject({
  to: z.array(AttendeeSchema).min(1),
  subject: z.string().optional(),
  plain_text: z.string().optional(),
});

const PageQuerySchema = z.object({
  cursor: z.coerce.number().int().default(0),
  limit: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
});

const EmailsQuerySchema = z.strictObject({
  after: z.iso.datetime().optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
  meta_only: z.enum(["false", "true"]).optional(),
});

export type FakeEmail = z.infer<typeof SendBodySchema> & {
  accountId: string;
  date: string;
  id: string;
  message_id: string;
  thread_id: string;
};

interface FakeMailboxesOptions {
  findAccount: (accountId: string) => FakeAccount | undefined;
  refuse: (c: Context, failure: UnipileFailure) => Response;
}

type SentIds = Partial<Pick<FakeEmail, "id" | "message_id">>;

function pageOf(c: Context, items: readonly object[], object: string): Response {
  const { cursor, limit } = PageQuerySchema.parse(c.req.query());
  const next = cursor + limit;

  return c.json({
    object,
    data: items.slice(cursor, next),
    ...(next < items.length && { next_cursor: String(next) }),
  });
}

export class FakeMailboxes {
  public readonly folders: Array<{ id: string; name: string; role?: string }> = [...FOLDERS];

  public readonly sent: FakeEmail[] = [];

  private readonly afterSend: Array<() => Promise<Response>> = [];

  private idsInAnswer: ((email: FakeEmail) => SentIds) | null = null;

  private readonly options: FakeMailboxesOptions;

  private readonly refusals: UnipileFailure[] = [];

  public constructor(app: Hono, options: FakeMailboxesOptions) {
    this.options = options;
    app.post("/v2/:accountId/emails/send", async (c) => this.send(c));
    app.get("/v2/:accountId/emails/:emailId", (c) => this.read(c));
    app.get("/v2/:accountId/folders", (c) => this.listFolders(c));
    app.get("/v2/:accountId/folders/:folderId/emails", (c) => this.listEmails(c));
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

  public answerSendsWith(ids: (email: FakeEmail) => SentIds): void {
    this.idsInAnswer = ids;
  }

  private accountOf(c: Context): FakeAccount | Response {
    const account = this.options.findAccount(c.req.param("accountId") ?? "");

    if (account === undefined) {
      return this.options.refuse(c, {
        status: httpStatus.NOT_FOUND,
        type: "api/resource_not_found",
      });
    }

    return account.status === "running"
      ? account
      : this.options.refuse(c, {
          status: httpStatus.UNAUTHORIZED,
          type: "provider/invalid_authorization",
        });
  }

  private async send(c: Context): Promise<Response> {
    const account = this.accountOf(c);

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

    const id = randomUUID();
    const email = {
      ...body.data,
      accountId: account.id,
      date: new Date().toISOString(),
      id: `email_${id}`,
      message_id: `<${id}@mail.example>`,
      thread_id: `thread_${id}`,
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
    const account = this.accountOf(c);

    if (account instanceof Response) {
      return account;
    }

    const email = this.sent.find(({ id }) => id === c.req.param("emailId"));

    return email === undefined
      ? this.options.refuse(c, {
          status: httpStatus.NOT_FOUND,
          type: "provider/resource_not_found",
        })
      : c.json({ object: "Email", ...email, folders: ["folder_sent"] });
  }

  private listFolders(c: Context): Response {
    const account = this.accountOf(c);
    const folders = this.folders.map((folder) => ({
      object: "EmailFolder",
      ...folder,
      total_count: 1,
      unread_count: 0,
    }));

    return account instanceof Response ? account : pageOf(c, folders, "EmailFolders");
  }

  private listEmails(c: Context): Response {
    const account = this.accountOf(c);

    if (account instanceof Response) {
      return account;
    }

    const { after = "" } = EmailsQuerySchema.parse(c.req.query());
    const emails = this.sent
      .filter(
        ({ accountId, date }) =>
          accountId === account.id && date > after && c.req.param("folderId") === "folder_sent",
      )
      .toSorted((left, right) => right.date.localeCompare(left.date))
      .map(({ plain_text: _body, ...email }) => ({
        object: "Email",
        ...email,
        body: "",
        body_plain: "",
        folders: ["folder_sent"],
      }));

    return pageOf(c, emails, "Emails");
  }
}
