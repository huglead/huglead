import { SendingAccountKind } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { inspect } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import {
  type AuthLinkRequest,
  createAuthLink,
  deleteAccount,
  isAccountGone,
  isGoneAtProvider,
  readAccount,
  UnipileError,
} from "../../../../src/engine/vendors/unipile.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

const LINK = "https://auth.unipile.com/login/1";
const SECRETS = ["li_at=cookie", "hunter2-password", "ya29.token"];
const FACT_NAMES = ["name", "provider", "providerUserId", "status"];
const ACCOUNT = {
  id: "acc_1",
  is_locked: false,
  name: "Ada Lovelace",
  provider: "linkedin",
  status: "running",
  user_id: "ACoA1",
};
const REQUEST: AuthLinkRequest = {
  kind: "linkedin",
  redirectUrl: "https://huglead.com/acme/settings/sending",
  state: "s_1",
};

const LinkedinBodySchema = z.object({
  config: z.strictObject({
    linkedin: z.strictObject({
      allow_methods: z.tuple([z.literal("credentials")]),
      allow_product_selection: z.literal(false),
      products: z.tuple([z.literal("classic")]),
    }),
  }),
});
const EmailBodySchema = z.object({ config: z.undefined().optional() });

const linkRequests: fc.Arbitrary<AuthLinkRequest> = fc.record(
  {
    accountId: fc.uuid().map((id) => `acc_${id}`),
    kind: fc.constantFrom(...Object.values(SendingAccountKind)),
    redirectUrl: fc.webUrl(),
    state: fc.uuid(),
  },
  { requiredKeys: ["kind", "redirectUrl", "state"] },
);

let requests: Request[];

function answer(response: () => Response | Promise<Response>): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return response();
  });
}

async function failureOf(call: Promise<unknown>): Promise<UnipileError> {
  const [result] = await Promise.allSettled([call]);

  if (result.status === "fulfilled" || !(result.reason instanceof UnipileError)) {
    throw new Error("The call didn't fail with a UnipileError");
  }

  return result.reason;
}

beforeEach(() => {
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("createAuthLink", () => {
  it("never asks for a proxy, cookies, the browser extension or a paid LinkedIn product", async () => {
    answer(() => Response.json({ object: "HostedAuthLink", link: LINK }));

    await fc.assert(
      fc.asyncProperty(linkRequests, async (request) => {
        await expect(createAuthLink(request)).resolves.toBe(LINK);

        const { accountId, kind, redirectUrl, state } = request;
        const body = Object(await requests.at(-1)?.json());
        const schema = kind === "linkedin" ? LinkedinBodySchema : EmailBodySchema;
        const names = ["expires_on", "redirect_uri", "state"];
        names.push(accountId === undefined ? "providers" : "account_id");
        names.push(...(kind === "linkedin" ? ["config"] : []));

        expect(schema.safeParse(body).success).toBe(true);
        expect(Object.keys(body).toSorted()).toEqual(names.toSorted());
        expect(body).toMatchObject({ redirect_uri: redirectUrl, state });
      }),
    );
  });

  it("asks for a mailbox at Google, Outlook or anywhere else", async () => {
    answer(() => Response.json({ object: "HostedAuthLink", link: LINK }));

    await createAuthLink({ ...REQUEST, kind: "email" });

    await expect(requests[0]?.json()).resolves.toMatchObject({
      providers: ["google", "outlook", "imap"],
    });
    expect(requests[0]?.headers.get("x-api-key")).toBe("unipile-key");
  });

  it.each([
    { name: "a link that isn't a web page", body: { link: "javascript:alert(1)" } },
    { name: "no link", body: { object: "HostedAuthLink" } },
  ])("refuses an answer with $name", async ({ body }) => {
    answer(() => Response.json(body));

    const failure = await failureOf(createAuthLink(REQUEST));

    expect(failure.message).toBe("Unipile auth_link gave an answer that can't be read");
  });

  it("goes where local work points it", async () => {
    env.UNIPILE_BASE_URL = "http://localhost:1/v2";
    routeOrigin("http://localhost:1", async (request) => {
      requests.push(request);
      return Response.json({ link: "http://localhost:1/login/1" });
    });

    await createAuthLink(REQUEST);

    expect(requests[0]?.url).toBe("http://localhost:1/v2/auth/link");
  });

  it.each([
    { name: "no key", key: undefined },
    { name: "a key that doesn't fit in a header", key: "unipile\nkey" },
  ])("asks nobody with $name, and doesn't repeat the key", async ({ key }) => {
    env.UNIPILE_API_KEY = key;

    const failure = await failureOf(createAuthLink(REQUEST));

    expect(failure.message).toBe("Unipile auth_link needs an API key that fits in a header");
    expect(failure.cause).toBeUndefined();
  });

  it("stops waiting after ten seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(() => Response.json({ link: LINK }));

    await createAuthLink(REQUEST);

    expect(timeout).toHaveBeenCalledExactlyOnceWith(time.TEN_SECONDS);
    timeout.mockRestore();
  });
});

describe("readAccount", () => {
  it("keeps four facts of an account and nothing else Unipile sends along", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.string(), fc.constantFrom(...SECRETS)),
        fc.constantFrom(...SECRETS),
        async (extra, secret) => {
          answer(() =>
            Response.json({ ...extra, metadata: { secret }, proxy: secret, ...ACCOUNT }),
          );

          const facts = await readAccount("acc_1");

          expect(Object.keys(facts).toSorted()).toEqual(FACT_NAMES);
          expect(facts).toEqual({
            name: "Ada Lovelace",
            provider: "linkedin",
            providerUserId: "ACoA1",
            status: "running",
          });
        },
      ),
    );
  });

  it("reads an account without a name or a user id", async () => {
    answer(() => Response.json({ ...ACCOUNT, name: " ", user_id: null }));

    await expect(readAccount("acc/1")).resolves.toMatchObject({ name: null, providerUserId: null });
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/accounts/acc%2F1");
  });
});

describe("deleteAccount", () => {
  it.each([
    { name: "deleted it", body: { success: true }, status: httpStatus.OK },
    {
      name: "no longer knows it",
      body: { type: "api/resource_not_found" },
      status: httpStatus.NOT_FOUND,
    },
  ])("is done when Unipile $name", async ({ body, status }) => {
    answer(() => Response.json(body, { status }));

    await expect(deleteAccount("acc/1")).resolves.toBeUndefined();
    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ["DELETE", "https://api.unipile.com/v2/accounts/acc%2F1"],
    ]);
  });

  it.each([
    { name: "says it didn't work", body: { success: false }, status: httpStatus.OK },
    { name: "says nothing we can read", body: null, status: httpStatus.OK },
    { name: "has no such address", body: "404 page not found", status: httpStatus.NOT_FOUND },
    {
      name: "can't find something at the provider",
      body: { type: "provider/resource_not_found" },
      status: httpStatus.NOT_FOUND,
    },
    {
      name: "is down",
      body: { type: "api/internal_error" },
      status: httpStatus.INTERNAL_SERVER_ERROR,
    },
  ])("isn't done when Unipile $name", async ({ body, status }) => {
    answer(() => Response.json(body, { status }));

    await expect(failureOf(deleteAccount("acc_1"))).resolves.toMatchObject({ status });
  });
});

describe("what a failed call says", () => {
  it.each([
    {
      name: "the documented error",
      body: { type: "api/resource_not_found", req_id: "r_1" },
      message: "Unipile account answered HTTP 404, api/resource_not_found, request r_1",
      isGone: true,
    },
    {
      name: "the error with the other request id",
      body: { type: "provider/resource_not_found", "req-id": 7 },
      message: "Unipile account answered HTTP 404, provider/resource_not_found, request 7",
      isGone: false,
    },
    { name: "a list", body: [], message: "Unipile account answered HTTP 404", isGone: false },
    { name: "text", body: null, message: "Unipile account answered HTTP 404", isGone: false },
  ])("names $name, but never its title or detail", async ({ body, isGone, message }) => {
    const details = { title: "acc_other", detail: "acc_other" };
    const text = JSON.stringify(body && !Array.isArray(body) ? { ...details, ...body } : body);
    answer(() => new Response(text, { status: httpStatus.NOT_FOUND }));

    const failure = await failureOf(readAccount("acc_1"));

    expect(failure).toMatchObject({ message, status: httpStatus.NOT_FOUND });
    expect(isAccountGone(failure)).toBe(isGone);
  });

  it("survives an answer that isn't JSON, and no answer", async () => {
    answer(() => new Response("<html>", { status: httpStatus.BAD_GATEWAY }));
    const unread = await failureOf(readAccount("acc_1"));
    expect(unread).toMatchObject({ message: "Unipile account answered HTTP 502", type: null });

    answer(async () => Promise.reject(new TypeError("fetch failed")));
    const unreached = await failureOf(readAccount("acc_1"));
    expect(unreached).toMatchObject({
      message: "Unipile account could not be reached",
      status: null,
    });
  });
});

describe("what a provider says about a refusal", () => {
  it("can be asked for, and is in no report", async () => {
    const detail = "You have reached the limit for relation requests.";
    answer(() =>
      Response.json(
        { detail, type: "provider/usage_limit_reached" },
        { status: httpStatus.FORBIDDEN },
      ),
    );

    const failure = await failureOf(readAccount("acc_1"));

    expect(failure.says(/limit/u)).toBe(true);
    expect(failure.says(/weeks/u)).toBe(false);
    expect(new UnipileError("Unipile answered").says(/limit/u)).toBe(false);
    expect(inspect(failure)).not.toContain("limit for");
    expect(JSON.stringify(failure)).not.toContain("limit for");
  });
});

describe("isGoneAtProvider", () => {
  it.each([
    [404, "provider/resource_not_found", true],
    [404, "api/resource_not_found", false],
    [410, "provider/resource_not_found", false],
  ])("reads HTTP %i %s as %j", (status, type, expected) => {
    expect(isGoneAtProvider(new UnipileError("Unipile answered", { status, type }))).toBe(expected);
  });

  it("isn't true for an error that isn't Unipile's", () => {
    expect(isGoneAtProvider(new Error("404"))).toBe(false);
  });
});
