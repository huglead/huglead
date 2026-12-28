import { httpStatus } from "@huglead/shared/constants";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createHmac, randomUUID } from "node:crypto";
import * as z from "zod";

const LINKEDIN = "linkedin";

const ProviderSchema = z.enum([LINKEDIN, "google", "outlook", "imap"]);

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

export interface FakeAccount {
  id: string;
  is_locked: boolean;
  name: string;
  provider: z.infer<typeof ProviderSchema>;
  status: string;
  user_id: string;
}

export interface UnipileEvent {
  body: string;
  signature: string;
}

export interface Login {
  accountId: string;
  event: UnipileEvent;
  returnUrl: string;
}

interface FakeUnipileOptions {
  apiKey: string;
  loginOrigin: string;
  webhookSecret: string;
}

interface UnipileFailure {
  detail?: string;
  status: ContentfulStatusCode;
  type: string;
}

type Person = Partial<Pick<FakeAccount, "name" | "user_id">>;

export function signUnipileEvent(body: string, secret: string, timestamp = "1798459200"): string {
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v0=${signature}`;
}

export class FakeUnipile {
  public readonly accounts = new Map<string, FakeAccount>();

  public readonly app = new Hono();

  public readonly links = new Map<string, AuthLinkBody>();

  public readonly requests: Request[] = [];

  private readonly answers: Array<() => Promise<Response>> = [];

  private readonly options: FakeUnipileOptions;

  public constructor(options: FakeUnipileOptions) {
    this.options = options;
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

  private accountOf(accountId: string): FakeAccount {
    const account = this.accounts.get(accountId);

    if (account === undefined) {
      throw new Error(`The fake Unipile has no account ${accountId}`);
    }

    return account;
  }

  private linkOf(link: string): AuthLinkBody {
    const body = this.links.get(link);

    if (body === undefined) {
      throw new Error(`The fake Unipile made no link ${link}`);
    }

    return body;
  }

  private addAccount(provider: FakeAccount["provider"], person: Person): FakeAccount {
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
