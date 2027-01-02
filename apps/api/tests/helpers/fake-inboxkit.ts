import { httpStatus } from "@huglead/shared/constants";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { randomUUID } from "node:crypto";
import * as z from "zod";

export const INBOXKIT_PATH = "/v1/api";

const PRICE = 11;

const SearchBodySchema = z.strictObject({
  check_banned: z.boolean(),
  check_google_workspace_availability: z.boolean(),
  check_ms365_workspace_availability: z.boolean(),
  keyword: z.string().min(1),
  num: z.int().min(1).max(100),
  page: z.int().min(1),
  registration_years: z.int().min(1).max(10),
  show_unavailable: z.boolean(),
  tlds: z.array(z.string().startsWith(".")).min(1),
});

const ContactFieldSchema = z.string().min(1);

const RegisterBodySchema = z.strictObject({
  contact_details: z.strictObject({
    address_line1: ContactFieldSchema,
    city: ContactFieldSchema,
    country: ContactFieldSchema,
    email: z.email(),
    first_name: ContactFieldSchema,
    last_name: ContactFieldSchema,
    phone: ContactFieldSchema,
    postal_code: ContactFieldSchema,
    state: ContactFieldSchema,
  }),
  domain_forwarding_url: z.url(),
  domains: z
    .array(z.strictObject({ name: z.string(), registration_years: z.int().min(1).max(10) }))
    .min(1),
  use_wallet_balance: z.boolean(),
});

const ListBodySchema = z.strictObject({
  keywords: z.string().optional(),
  limit: z.int().min(1),
  page: z.int().min(1),
  uids: z.array(z.string()).optional(),
});

export type FakeInboxkitOperation = "list" | "register" | "search";

export type FakeOffer = Partial<{
  available: boolean;
  banned: boolean;
  google_workspace_available: boolean;
  is_premium: boolean;
  price: number;
}>;

export interface FakeDomain {
  name: string;
  status: string;
  uid: string;
}

export type FakeDomainOrder = z.infer<typeof RegisterBodySchema>;

interface FakeInboxkitOptions {
  apiKey: string;
  workspaceId: string;
}

type Next = () => Promise<void>;
type Answer = (next: Next) => Promise<Response | undefined>;

function operationOf({ path }: { path: string }): string {
  return path.split("/").at(-1) ?? "";
}

export class FakeInboxkit {
  public readonly app = new Hono();

  public readonly domains = new Map<string, FakeDomain>();

  public readonly offers = new Map<string, FakeOffer>();

  public readonly orders: FakeDomainOrder[] = [];

  public readonly requests: Request[] = [];

  public wallet = 1_000;

  private readonly answers = new Map<string, Answer[]>();

  public constructor({ apiKey, workspaceId }: FakeInboxkitOptions) {
    this.app.onError((err) => {
      throw err;
    });
    this.app.use(`${INBOXKIT_PATH}/*`, async (c, next) => {
      this.requests.push(c.req.raw.clone());

      if (
        c.req.header("authorization") !== `Bearer ${apiKey}` ||
        c.req.header("x-workspace-id") !== workspaceId
      ) {
        return this.refuse(c, httpStatus.UNAUTHORIZED, "Unauthorized");
      }

      const answer = this.answers.get(operationOf(c.req))?.shift();

      if (answer !== undefined) {
        return answer(next);
      }

      await next();
      return undefined;
    });
    this.app.post(`${INBOXKIT_PATH}/domains/search`, async (c) => this.search(c));
    this.app.post(`${INBOXKIT_PATH}/domains/register`, async (c) => this.register(c));
    this.app.post(`${INBOXKIT_PATH}/domains/list`, async (c) => this.list(c));
  }

  public answerNext(operation: FakeInboxkitOperation, answer: Answer): void {
    this.answers.set(operation, [...(this.answers.get(operation) ?? []), answer]);
  }

  public refuseNext(operation: FakeInboxkitOperation, status: ContentfulStatusCode): void {
    this.answerNext(operation, async () =>
      Response.json({ error: true, message: "Refused" }, { status }),
    );
  }

  public loseNextAnswer(operation: FakeInboxkitOperation): void {
    this.answerNext(operation, async (next) => {
      await next();
      throw new TypeError("fetch failed");
    });
  }

  public loseNextRequest(operation: FakeInboxkitOperation): void {
    this.answerNext(operation, async () => Promise.reject(new TypeError("fetch failed")));
  }

  public recover(): void {
    this.answers.clear();
  }

  public addDomain(name: string, status = "registration_in_progress"): FakeDomain {
    const domain = { name, status, uid: randomUUID() };
    this.domains.set(domain.uid, domain);
    return domain;
  }

  public change(name: string, status: string): void {
    for (const domain of this.domains.values()) {
      if (domain.name === name) {
        domain.status = status;
      }
    }
  }

  private offerOf(name: string): Required<FakeOffer> {
    return {
      available: [...this.domains.values()].every((domain) => domain.name !== name),
      banned: false,
      google_workspace_available: true,
      is_premium: false,
      price: PRICE,
      ...this.offers.get(name),
    };
  }

  private async search(c: Context): Promise<Response> {
    const { data: body } = SearchBodySchema.safeParse(await c.req.json());

    if (body === undefined) {
      return this.refuse(c, httpStatus.BAD_REQUEST, "Invalid search");
    }

    const domains = [`my${body.keyword}`, body.keyword]
      .flatMap((label) => body.tlds.map((tld) => `${label}${tld}`))
      .map((name) => ({ name, ms365_workspace_available: true, ...this.offerOf(name) }))
      .filter(({ available }) => available || body.show_unavailable)
      .slice(0, body.num);

    return c.json({ error: false, message: "Domains retrieved successfully", domains });
  }

  private async register(c: Context): Promise<Response> {
    const { data: body } = RegisterBodySchema.safeParse(await c.req.json());

    if (body === undefined) {
      return this.refuse(c, httpStatus.BAD_REQUEST, "Invalid input data");
    }

    this.orders.push(body);
    const names = body.domains.map(({ name }) => name);
    const cost = names.length * PRICE;

    if (names.some((name) => !this.offerOf(name).available)) {
      return this.refuse(c, httpStatus.CONFLICT, "One or more domains are no longer available");
    }

    if (!body.use_wallet_balance) {
      const waiting = names.map((name) => this.addDomain(name, "pending_payment"));

      return c.json({
        error: false,
        message: "Payment session created successfully",
        url: "https://checkout.stripe.com/pay/cs_test",
        session_id: "cs_test",
        domains_count: names.length,
        total_cost: cost,
        domain_uids: waiting.map(({ uid }) => uid),
      });
    }

    if (this.wallet < cost) {
      return this.refuse(c, httpStatus.PAYMENT_REQUIRED, "Insufficient wallet balance");
    }

    this.wallet -= cost;
    const bought = names.map((name) => this.addDomain(name));

    return c.json({
      error: false,
      message: "Domains registration initiated successfully",
      domains_count: names.length,
      total_cost: cost,
      payment_type: "wallet",
      domain_uids: bought.map(({ uid }) => uid),
    });
  }

  private async list(c: Context): Promise<Response> {
    const { data: body } = ListBodySchema.safeParse(await c.req.json());

    if (body === undefined) {
      return this.refuse(c, httpStatus.BAD_REQUEST, "Invalid filter");
    }

    const { keywords = "", limit, page, uids } = body;
    const found = [...this.domains.values()].filter(
      ({ name, uid }) => name.includes(keywords) && (uids?.includes(uid) ?? true),
    );

    return c.json({
      error: false,
      message: "Domains retrieved successfully",
      domains: found.slice((page - 1) * limit, page * limit),
      total: found.length,
    });
  }

  private refuse(c: Context, status: ContentfulStatusCode, message: string): Response {
    return c.json({ error: true, message }, status);
  }
}
