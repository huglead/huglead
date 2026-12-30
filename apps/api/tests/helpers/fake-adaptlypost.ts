import { httpStatus, time } from "@huglead/shared/constants";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createHmac, randomUUID } from "node:crypto";
import * as z from "zod";

export const ADAPTLYPOST_PATH = "/post/api/v1";

const PlatformSchema = z.enum(["INSTAGRAM", "LINKEDIN", "TWITTER", "YOUTUBE"]);

export type FakePlatform = z.infer<typeof PlatformSchema>;

function isReturnUrl(value: string): boolean {
  const { hostname, password, protocol, username } = new URL(value);
  const isAllowed = protocol === "https:" || (protocol === "http:" && hostname === "localhost");

  return isAllowed && username === "" && password === "";
}

const LoginLinkBodySchema = z.strictObject({
  allowedPlatforms: z.array(PlatformSchema).min(1),
  expiresAt: z.iso.datetime(),
  maxAccounts: z.int().min(1),
  name: z.string().min(1).max(80),
  returnUrl: z.url().max(2048).refine(isReturnUrl),
  visibility: z.enum(["PRIVATE", "PUBLIC"]),
});

type LoginLinkBody = z.infer<typeof LoginLinkBodySchema>;

interface FakeLink extends LoginLinkBody {
  connected: number;
}

export interface FakeAdaptlyAccount {
  displayName: string | null;
  id: string;
  platform: FakePlatform;
  status: "active" | "unauthorized";
  username: string | null;
}

export type FakeProfile = Partial<Pick<FakeAdaptlyAccount, "displayName" | "username">>;

export type FakeOperation =
  "DELETE connect-links" | "DELETE social-accounts" | "GET social-accounts" | "POST connect-links";

export interface AdaptlyPostEvent {
  body: string;
  signature: string;
  timestamp: string;
}

export interface AdaptlyPostLogin {
  accountId: string;
  returnUrl: string;
}

interface FakeAdaptlyPostOptions {
  apiKey: string;
  loginOrigin: string;
  webhookSecret: string;
}

type Next = () => Promise<void>;
type Answer = (next: Next) => Promise<Response | undefined>;

function tokenIn(startUrl: string): string {
  return startUrl.split("/").at(-3) ?? "";
}

export function signAdaptlyPostEvent(
  body: string,
  secret: string,
  timestamp = "1798459200",
): AdaptlyPostEvent {
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return { body, signature: `sha256=${signature}`, timestamp };
}

export class FakeAdaptlyPost {
  public readonly accounts = new Map<string, FakeAdaptlyAccount>();

  public readonly app = new Hono();

  public readonly links = new Map<string, FakeLink>();

  public readonly requests: Request[] = [];

  private readonly answers = new Map<FakeOperation, Answer[]>();

  public constructor(private readonly options: FakeAdaptlyPostOptions) {
    this.app.onError((err) => {
      throw err;
    });
    this.app.use(`${ADAPTLYPOST_PATH}/*`, async (c, next) => {
      this.requests.push(c.req.raw.clone());

      if (c.req.header("authorization") !== `Bearer ${options.apiKey}`) {
        return this.refuse(c, httpStatus.UNAUTHORIZED, "invalid_api_key");
      }

      const [resource = ""] = c.req.path.slice(ADAPTLYPOST_PATH.length + 1).split("/", 1);
      const answer = [...this.answers].find(([key]) => key === `${c.req.method} ${resource}`);
      return (answer?.[1].shift() ?? this.answerNormally)(next);
    });
    this.app.post(`${ADAPTLYPOST_PATH}/connect-links`, async (c) => this.createLink(c));
    this.app.delete(`${ADAPTLYPOST_PATH}/connect-links/:token`, (c) =>
      this.links.delete(c.req.param("token"))
        ? c.json({ success: true })
        : this.refuse(c, httpStatus.NOT_FOUND, "not_found"),
    );
    this.app.get(`${ADAPTLYPOST_PATH}/social-accounts`, (c) =>
      c.json({ accounts: [...this.accounts.values()] }),
    );
    this.app.delete(`${ADAPTLYPOST_PATH}/social-accounts/:id`, (c) =>
      this.deleteAccount(c, c.req.param("id")),
    );
  }

  public answerNext(operation: FakeOperation, answer: Answer): void {
    this.answers.set(operation, [...(this.answers.get(operation) ?? []), answer]);
  }

  public refuseNext(
    operation: FakeOperation,
    status: ContentfulStatusCode = httpStatus.INTERNAL_SERVER_ERROR,
    code = "internal_error",
  ): void {
    this.answerNext(operation, async () =>
      Response.json({ code, error: code, message: code, statusCode: status }, { status }),
    );
  }

  public loseNextAnswer(operation: FakeOperation): void {
    this.answerNext(operation, async (next) => {
      await next();
      throw new TypeError("fetch failed");
    });
  }

  public recover(): void {
    this.answers.clear();
  }

  public canLogIn(startUrl: string): boolean {
    const link = this.links.get(tokenIn(startUrl));

    return (
      link !== undefined &&
      link.connected < link.maxAccounts &&
      new Date(link.expiresAt).getTime() > Date.now()
    );
  }

  public logIn(startUrl: string, profile: FakeProfile = {}): AdaptlyPostLogin {
    const { link, platform } = this.linkOf(startUrl);

    if (!this.canLogIn(startUrl)) {
      throw new Error("The fake AdaptlyPost's link no longer works");
    }

    link.connected += 1;
    const wanted = { displayName: "Ada Lovelace", username: "ada", ...profile };
    const known = [...this.accounts.values()].find(
      (account) => account.platform === platform && account.username === wanted.username,
    );
    const account = Object.assign(known ?? this.addAccount(platform, wanted), {
      status: "active" as const,
    });

    return {
      accountId: account.id,
      returnUrl: this.returnUrl(link, { status: "connected", platform, accountId: account.id }),
    };
  }

  public cancelLogin(startUrl: string): string {
    const { link, platform } = this.linkOf(startUrl);

    return this.returnUrl(link, {
      status: "error",
      platform,
      error: "cancelled",
      message: "Call this number to connect your account",
    });
  }

  public addAccount(platform: FakePlatform, profile: FakeProfile = {}): FakeAdaptlyAccount {
    const id = randomUUID();
    const account: FakeAdaptlyAccount = {
      displayName: "Ada Lovelace",
      id,
      platform,
      status: "active",
      username: "ada",
      ...profile,
    };

    this.accounts.set(id, account);
    return account;
  }

  public signOut(accountId: string): AdaptlyPostEvent {
    const account = this.accounts.get(accountId);

    if (account === undefined) {
      throw new Error(`The fake AdaptlyPost has no account ${accountId}`);
    }

    account.status = "unauthorized";
    return this.event("account.unauthorized", { account });
  }

  public event(event: string, data: object): AdaptlyPostEvent {
    const body = JSON.stringify({
      id: `evt_${randomUUID()}`,
      event,
      createdAt: new Date().toISOString(),
      data,
    });

    return signAdaptlyPostEvent(body, this.options.webhookSecret);
  }

  private readonly answerNormally: Answer = async (next) => {
    await next();
    return undefined;
  };

  private linkOf(startUrl: string): { link: FakeLink; platform: FakePlatform } {
    const link = this.links.get(tokenIn(startUrl));

    if (link === undefined) {
      throw new Error(`The fake AdaptlyPost made no link ${startUrl}`);
    }

    return { link, platform: PlatformSchema.parse(startUrl.split("/").at(-2)) };
  }

  private returnUrl(link: FakeLink, answer: Record<string, string>): string {
    const url = new URL(link.returnUrl);

    for (const [name, value] of Object.entries(answer)) {
      url.searchParams.append(name, value);
    }

    return url.href;
  }

  private refuse(c: Context, status: ContentfulStatusCode, code: string): Response {
    return c.json({ code, error: code, message: code, statusCode: status }, status);
  }

  private async createLink(c: Context): Promise<Response> {
    const { data: body } = LoginLinkBodySchema.safeParse(await c.req.json());
    const lifetime = body && new Date(body.expiresAt).getTime() - Date.now();

    if (body === undefined || lifetime === undefined || lifetime < time.ONE_HOUR) {
      return this.refuse(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    const token = randomUUID();
    const url = `${this.options.loginOrigin}/auth/connect/${token}`;
    this.links.set(token, { ...body, connected: 0 });

    return c.json(
      {
        ...body,
        token,
        url,
        startUrls: body.allowedPlatforms.map((platform) => ({
          platform,
          url: `${url}/${platform}/start`,
        })),
      },
      httpStatus.CREATED,
    );
  }

  private deleteAccount(c: Context, id: string): Response {
    const account = this.accounts.get(id);

    if (account === undefined) {
      return this.refuse(c, httpStatus.NOT_FOUND, "not_found");
    }

    this.accounts.delete(id);
    const { displayName, platform } = account;
    return c.json({ id, platform, displayName, removed: true });
  }
}
