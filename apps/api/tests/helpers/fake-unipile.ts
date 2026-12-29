import { httpStatus, time } from "@huglead/shared/constants";
import { type Context, Hono } from "hono";
import { createHmac, randomUUID } from "node:crypto";
import * as z from "zod";
import { FakeLinkedin, type FakeLinkedinMessage, type FakePerson } from "./fake-linkedin.js";
import { type ArrivedEmail, type FakeEmail, FakeMailboxes } from "./fake-mailboxes.js";
import { FakePosts } from "./fake-posts.js";
import {
  DEFAULT_PAGE,
  type FakeAccount,
  LINKEDIN,
  ProviderSchema,
  type UnipileFailure,
} from "./fake-unipile-part.js";

const ENDPOINT_ID = "we_1";
const MAX_PAGE = 1000;

const AuthLinkBodySchema = z
  .strictObject({
    account_id: z.string().startsWith("acc_").optional(),
    config: z
      .strictObject({
        google: z.unknown(),
        imap: z.unknown(),
        linkedin: z
          .strictObject({
            allow_methods: z.array(z.enum(["cookies", "credentials", "unilogin"])).min(1),
            allow_product_selection: z.boolean(),
            auto_proxy_config: z.unknown(),
            custom_proxy: z.unknown(),
            products: z
              .array(z.enum(["classic", "company", "recruiter", "sales_navigator"]))
              .min(1),
          })
          .partial(),
        outlook: z.unknown(),
      })
      .partial()
      .optional(),
    expires_on: z.iso.datetime({ precision: 3 }),
    providers: z.union([ProviderSchema, z.array(ProviderSchema).min(1)]).optional(),
    redirect_uri: z.url(),
    state: z.string().optional(),
  })
  .refine(
    ({ account_id: accountId, providers }) =>
      (accountId === undefined) !== (providers === undefined),
  );

type AuthLinkBody = z.infer<typeof AuthLinkBodySchema>;

const ConversationsQuerySchema = z.strictObject({
  created_after: z.iso.datetime().optional(),
  endpoint_id: z.literal(ENDPOINT_ID),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE),
  status: z.enum(["failed", "success"]).optional(),
});

const PageQuerySchema = z.object({
  cursor: z.coerce.number().int().default(0),
  limit: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  offset: z.coerce.number().int().min(0).default(0),
});

export const offsetHandling = ["honoured", "ignored", "refused"] as const;

export type OffsetHandling = (typeof offsetHandling)[number];

const EventBodySchema = z.object({ id: z.string(), type: z.string() });

export interface UnipileEvent {
  body: string;
  signature: string;
}

export interface Login {
  accountId: string;
  event: UnipileEvent;
  returnUrl: string;
}

interface MissedEvent {
  event: UnipileEvent;
  failedAt: Date;
  type: string;
}

interface WebhookEndpoint {
  enabled: boolean;
  id: string;
  url: string;
}

interface FakeUnipileOptions {
  apiKey: string;
  loginOrigin: string;
  webhookSecret: string;
  webhookUrl: string;
}

export type Person = Partial<Pick<FakeAccount, "name" | "user_id">>;

export function signUnipileEvent(body: string, secret: string, timestamp = "1798459200"): string {
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v0=${signature}`;
}

export class FakeUnipile {
  public readonly accounts = new Map<string, FakeAccount>();

  public readonly app = new Hono();

  public readonly endpoints: WebhookEndpoint[];

  public readonly links = new Map<string, AuthLinkBody>();

  public readonly linkedin: FakeLinkedin;

  public readonly mailboxes: FakeMailboxes;

  public readonly missed = new Map<string, MissedEvent>();

  public offsets: OffsetHandling = "honoured";

  public countsLists = false;

  public readonly posts: FakePosts;

  public readonly replays: UnipileEvent[] = [];

  public readonly requests: Request[] = [];

  private readonly answers: Array<() => Promise<Response>> = [];

  private readonly options: FakeUnipileOptions;

  public constructor(options: FakeUnipileOptions) {
    this.options = options;
    this.endpoints = [{ enabled: true, id: ENDPOINT_ID, url: options.webhookUrl }];
    this.app.onError((err) => {
      throw err;
    });
    this.app.use("/v2/*", async (c, next) => {
      this.requests.push(c.req.raw.clone());
      const answer = this.answers.shift();

      if (answer !== undefined) {
        return answer();
      }

      if (c.req.header("x-api-key") !== options.apiKey) {
        return this.refuse(c, {
          status: httpStatus.UNAUTHORIZED,
          type: "api/missing_authorization",
        });
      }

      return next();
    });
    this.app.post("/v2/auth/link", async (c) => this.createLink(c));
    this.app.get("/v2/accounts/:accountId", (c) => this.readAccount(c));
    this.app.delete("/v2/accounts/:accountId", (c) => this.deleteAccount(c));
    this.app.get("/v2/webhooks/endpoints/", (c) => this.listEndpoints(c));
    this.app.get("/v2/webhooks/conversations/", (c) => this.listConversations(c));
    this.app.post("/v2/webhooks/events/:eventId/replay", (c) => this.replay(c));
    const parts = {
      accountIn: (c: Context) => this.accountIn(c),
      page: (c: Context, items: readonly object[], object: string) => this.page(c, items, object),
      refuse: (c: Context, failure: UnipileFailure) => this.refuse(c, failure),
    };
    this.linkedin = new FakeLinkedin(this.app, parts);
    this.mailboxes = new FakeMailboxes(this.app, parts);
    this.posts = new FakePosts(this.app, parts);
  }

  public answerNextWith(answer: () => Promise<Response>): void {
    this.answers.push(answer);
  }

  public failNextWith({ detail = "", status, type }: UnipileFailure): void {
    this.answerNextWith(async () =>
      Response.json(
        { object: "Error", type, status, title: type, detail, req_id: "req_1" },
        { status },
      ),
    );
  }

  public logIn(link: string, person: Person = {}): Login {
    const {
      account_id: accountId,
      providers,
      redirect_uri: redirectUri,
      state,
    } = this.linkOf(link);
    const account =
      accountId === undefined
        ? this.addAccount([providers ?? LINKEDIN].flat()[0] ?? LINKEDIN, person)
        : this.accountOf(accountId);
    const returnUrl = new URL(redirectUri);
    account.status = "running";
    returnUrl.searchParams.set("account_id", account.id);
    returnUrl.searchParams.set("provider", account.provider);
    returnUrl.searchParams.set("state", state ?? "");

    return {
      accountId: account.id,
      event: this.event(accountId === undefined ? "account.add" : "account.reconnect", account.id, {
        account: { object: "Account", ...account },
        state,
      }),
      returnUrl: returnUrl.href,
    };
  }

  public failLogin(link: string, type: string): string {
    const returnUrl = new URL(this.linkOf(link).redirect_uri);
    returnUrl.searchParams.set("error_type", type);
    returnUrl.searchParams.set("error_title", "The login failed");
    returnUrl.searchParams.set("error_detail", "acc_someone_else");

    return returnUrl.href;
  }

  public change(accountId: string, change: Partial<FakeAccount>): UnipileEvent {
    const account = Object.assign(this.accountOf(accountId), change);
    const lockedType = account.is_locked ? "account.locked" : "account.unlocked";

    return this.event(
      change.is_locked === undefined ? `account.status.${account.status}` : lockedType,
      accountId,
      { timestamp: new Date().toISOString() },
    );
  }

  public accountOf(accountId: string): FakeAccount {
    const account = this.accounts.get(accountId);

    if (account === undefined) {
      throw new Error(`The fake Unipile has no account ${accountId}`);
    }

    return account;
  }

  public moveTo(accountId: string, before: string): void {
    this.linkedin.moveTo(accountId, before);
    this.mailboxes.moveTo(accountId, before);
  }

  public answer(sent: FakeEmail, change: Partial<ArrivedEmail> = {}): UnipileEvent {
    return this.arrive(sent.accountId, {
      from: sent.to,
      headers: [{ name: "In-Reply-To", value: sent.message_id }],
      subject: `Re: ${sent.subject ?? ""}`,
      thread_id: sent.thread_id,
      ...change,
    });
  }

  public arrive(accountId: string, change: Partial<ArrivedEmail> = {}): UnipileEvent {
    const email = this.mailboxes.arrive(this.accountOf(accountId).name, change);
    return this.event("email.new", accountId, { email, folder_id: email.folders[0] });
  }

  public connect(accountId: string, person: FakePerson): UnipileEvent {
    this.linkedin.relate(accountId, person, { distance: "FIRST_DEGREE", request: null });

    return this.event("relation.new", accountId, {
      object: "UserRelation",
      id: `relation_${randomUUID()}`,
      created_at: new Date().toISOString(),
      user: { id: person.id, object: "User", type: "individual", display_name: person.name },
    });
  }

  public write(accountId: string, person: FakePerson, text: string): UnipileEvent {
    const chat = this.linkedin.openChat(accountId, person);
    return this.messageEvent(this.linkedin.addMessage(chat, person.id, { text }));
  }

  public messageEvent(message: FakeLinkedinMessage, change: object = {}): UnipileEvent {
    const account = this.accountOf(message.accountId);

    return this.event("message.new", account.id, {
      ...this.linkedin.toMessage(message, account),
      ...change,
    });
  }

  public bounce(
    { accountId, message_id: messageId, to }: FakeEmail,
    type: string | null = "no_such_recipient",
  ): UnipileEvent {
    return this.event("email.new.bounce", accountId, {
      addresses: to.map(({ email }) => email).join(","),
      bounce_id: `email_${randomUUID()}`,
      code: "550",
      date: new Date().toISOString(),
      email_id: messageId,
      reason: "I'm sorry to have to inform you that your message could not be delivered.",
      type,
    });
  }

  public remove(accountId: string): UnipileEvent {
    const event = this.event("account.remove", accountId, { account: { id: accountId } });
    this.accounts.delete(accountId);

    return event;
  }

  public miss(event: UnipileEvent, failedAt: Date = new Date()): string {
    const { id, type } = EventBodySchema.parse(JSON.parse(event.body));
    this.missed.set(id, { event, failedAt, type });

    return id;
  }

  public event(type: string, accountId: string, payload: object): UnipileEvent {
    const account = this.accounts.get(accountId);
    const body = JSON.stringify({
      id: `evt_${randomUUID()}`,
      created_at: new Date().toISOString(),
      account_id: accountId,
      account_provider: account?.provider,
      account_name: account?.name,
      application_id: "app_1",
      application_production: true,
      type,
      payload,
    });

    return { body, signature: signUnipileEvent(body, this.options.webhookSecret) };
  }

  private accountIn(c: Context): FakeAccount | Response {
    const account = this.accounts.get(c.req.param("accountId") ?? "");

    if (account === undefined) {
      return this.refuse(c, { status: httpStatus.NOT_FOUND, type: "api/resource_not_found" });
    }

    return account.status === "running"
      ? account
      : this.refuse(c, {
          status: httpStatus.UNAUTHORIZED,
          type: "provider/invalid_authorization",
        });
  }

  private linkOf(link: string): AuthLinkBody {
    const body = this.links.get(link);

    if (body === undefined) {
      throw new Error(`The fake Unipile made no link ${link}`);
    }

    return body;
  }

  public addAccount(provider: FakeAccount["provider"], person: Person = {}): FakeAccount {
    const id = `acc_${randomUUID()}`;
    const account = {
      id,
      is_locked: false,
      name: provider === LINKEDIN ? "Ada Lovelace" : "ada@example.com",
      provider,
      status: "running",
      user_id: `user_${id}`,
      ...person,
    };

    this.accounts.set(id, account);
    return account;
  }

  private refuse(c: Context, { detail = "", status, type }: UnipileFailure): Response {
    return c.json({ object: "Error", type, status, title: type, detail, req_id: "req_1" }, status);
  }

  private page(c: Context, items: readonly object[], object: string): Response {
    const { cursor, limit, offset } = PageQuerySchema.parse(c.req.query());

    if (offset > 0 && this.offsets === "refused") {
      return this.refuse(c, { status: httpStatus.BAD_REQUEST, type: "api/invalid_parameters" });
    }

    const start = this.offsets === "honoured" ? cursor + offset : cursor;
    const next = start + limit;

    return c.json({
      object,
      data: items.slice(start, next),
      ...(next < items.length && { next_cursor: String(next) }),
      ...(this.countsLists && { total_count: items.length }),
    });
  }

  private async createLink(c: Context): Promise<Response> {
    const body = AuthLinkBodySchema.safeParse(await c.req.json());

    if (!body.success) {
      return this.refuse(c, { status: httpStatus.BAD_REQUEST, type: "api/invalid_parameters" });
    }

    const { account_id: accountId } = body.data;

    if (accountId !== undefined && !this.accounts.has(accountId)) {
      return this.refuse(c, { status: httpStatus.NOT_FOUND, type: "api/resource_not_found" });
    }

    const link = `${this.options.loginOrigin}/login/${randomUUID()}`;
    this.links.set(link, body.data);
    return c.json({ object: "HostedAuthLink", link });
  }

  private deleteAccount(c: Context): Response {
    return this.accounts.delete(c.req.param("accountId") ?? "")
      ? c.json({ success: true })
      : this.refuse(c, { status: httpStatus.NOT_FOUND, type: "api/resource_not_found" });
  }

  private listEndpoints(c: Context): Response {
    return c.json({
      object: "WebhookEndpoints",
      data: this.endpoints.map((endpoint) => ({
        object: "WebhookEndpoint",
        account_ids: [],
        application_id: "app_1",
        description: null,
        secret: this.options.webhookSecret,
        trigger_events: ["account.add"],
        ...endpoint,
      })),
      has_more: false,
    });
  }

  private listConversations(c: Context): Response {
    const query = ConversationsQuerySchema.safeParse(c.req.query());

    if (!query.success) {
      return this.refuse(c, { status: httpStatus.BAD_REQUEST, type: "api/invalid_parameters" });
    }

    const { created_after: createdAfter, endpoint_id: endpointId, limit, status } = query.data;
    const since = Math.max(Date.now() - time.ONE_WEEK, Date.parse(createdAfter ?? "1970-01-01"));
    const failed = [...this.missed]
      .filter(([, { failedAt }]) => status !== "success" && failedAt.getTime() >= since)
      .toSorted(([, a], [, b]) => b.failedAt.getTime() - a.failedAt.getTime());

    return c.json({
      object: "WebhookConversations",
      data: failed.slice(0, limit).map(([eventId, { failedAt, type }]) => ({
        object: "WebhookConversation",
        id: `wc_${eventId}`,
        created_at: failedAt.toISOString(),
        endpoint_id: endpointId,
        event_id: eventId,
        event_type: type,
        first_attempt: false,
        http_status: null,
      })),
      has_more: failed.length > limit,
    });
  }

  private replay(c: Context): Response {
    const eventId = c.req.param("eventId") ?? "";
    const missed = this.missed.get(eventId);

    if (missed === undefined) {
      return this.refuse(c, { status: httpStatus.NOT_FOUND, type: "api/resource_not_found" });
    }

    this.missed.delete(eventId);
    this.replays.push(missed.event);
    return c.json(
      { object: "EventReplay", event_id: eventId, endpoint_ids: [c.req.query("endpoint_id")] },
      httpStatus.ACCEPTED,
    );
  }

  private readAccount(c: Context): Response {
    const account = this.accounts.get(c.req.param("accountId") ?? "");

    return account === undefined
      ? this.refuse(c, { status: httpStatus.NOT_FOUND, type: "api/resource_not_found" })
      : c.json({
          object: "Account",
          ...account,
          application_id: "app_1",
          created_at: "2026-12-28T00:00:00.000Z",
          metadata: { connection_method: "credentials" },
        });
  }
}
