import { httpStatus } from "@huglead/shared/constants";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canBuyDomain,
  InboxkitError,
  isInboxkitSetUp,
  listDomains,
  registerDomain,
} from "../../../../src/engine/vendors/inboxkit.js";
import { env } from "../../../../src/env.js";
import {
  INBOXKIT_KEY,
  INBOXKIT_ORIGIN,
  INBOXKIT_WORKSPACE,
  REGISTRANT,
  setUpInboxkit,
} from "../../../helpers/domains.js";
import type { FakeInboxkit } from "../../../helpers/fake-inboxkit.js";
import { routeOrigin } from "../../../helpers/fetch-routes.js";

const ORDER = { forwardingUrl: "https://acme.com/", name: "getacme.com" };

let inboxkit: FakeInboxkit;

function answer(response: () => Response | Promise<Response>, origin = INBOXKIT_ORIGIN): Request[] {
  const requests: Request[] = [];

  routeOrigin(origin, async (request) => {
    requests.push(request);
    return response();
  });

  return requests;
}

beforeEach(() => {
  inboxkit = setUpInboxkit();
});

afterEach(() => {
  env.INBOXKIT_BASE_URL = undefined;
  vi.unstubAllGlobals();
});

describe("isInboxkitSetUp", () => {
  it.each([
    { name: "no JSON", value: "Ada Invented" },
    { name: "a field missing", value: JSON.stringify({ ...REGISTRANT, phone: undefined }) },
    { name: "a blank field", value: JSON.stringify({ ...REGISTRANT, city: " " }) },
    { name: "no email address", value: JSON.stringify({ ...REGISTRANT, email: "ada" }) },
  ])("is false with $name in the registrant", ({ value }) => {
    expect(isInboxkitSetUp()).toBe(true);
    env.DOMAIN_REGISTRANT = value;
    expect(isInboxkitSetUp()).toBe(false);
  });
});

describe("a request to InboxKit", () => {
  it("carries the key and the workspace in headers alone", async () => {
    const requests = answer(() => Response.json({ domains: [] }));
    await canBuyDomain("getacme.com");

    const [request] = requests;
    expect(request?.url).toBe(`${INBOXKIT_ORIGIN}/v1/api/domains/search`);
    expect(request?.headers.get("authorization")).toBe(`Bearer ${INBOXKIT_KEY}`);
    expect(request?.headers.get("x-workspace-id")).toBe(INBOXKIT_WORKSPACE);
    await expect(request?.text()).resolves.not.toContain(INBOXKIT_KEY);
  });

  it("goes to another address for a fake one", async () => {
    env.INBOXKIT_BASE_URL = "http://localhost:25440/v1/api";
    const requests = answer(() => Response.json({ domains: [] }), "http://localhost:25440");

    await expect(listDomains({ name: "getacme.com" })).resolves.toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it.each([
    { name: "a key is missing", key: undefined, workspace: INBOXKIT_WORKSPACE },
    { name: "a workspace is missing", key: INBOXKIT_KEY, workspace: undefined },
    { name: "a key doesn't fit in a header", key: "a\nb", workspace: INBOXKIT_WORKSPACE },
  ])("isn't sent when $name", async ({ key, workspace }) => {
    env.INBOXKIT_API_KEY = key;
    env.INBOXKIT_WORKSPACE_ID = workspace;

    await expect(canBuyDomain("getacme.com")).rejects.toThrow("fit in a header");
    expect(inboxkit.requests).toEqual([]);
  });

  it("names a refusal by its status, and nothing that InboxKit wrote", async () => {
    answer(() =>
      Response.json(
        { error: true, message: `${REGISTRANT.first_name} can't pay` },
        { status: httpStatus.PAYMENT_REQUIRED },
      ),
    );

    const err: unknown = await registerDomain(ORDER).catch((reason: unknown) => reason);

    expect(err).toBeInstanceOf(InboxkitError);
    expect(err).toMatchObject({
      message: "InboxKit domain_order answered HTTP 402",
      status: httpStatus.PAYMENT_REQUIRED,
    });
    expect(inspect(err)).not.toMatch(/Ada|inboxkit-key/);
  });

  it.each([
    { name: "no JSON", response: () => new Response("<html>") },
    { name: "another shape", response: () => Response.json({ domains: "none" }) },
  ])("has no status when the answer is $name", async ({ response }) => {
    answer(response);

    await expect(listDomains({ name: "getacme.com" })).rejects.toMatchObject({
      message: "InboxKit domain_list gave an answer that can't be read",
      status: null,
    });
  });

  it("has no status when InboxKit can't be reached", async () => {
    inboxkit.loseNextRequest("register");

    await expect(registerDomain(ORDER)).rejects.toMatchObject({
      message: "InboxKit domain_order could not be reached",
      status: null,
    });
  });
});

describe("canBuyDomain", () => {
  it.each([
    { name: "a free one for $20", offer: { price: 20 }, expected: true },
    { name: "a dearer one", offer: { price: 20.01 }, expected: false },
    { name: "a taken one", offer: { available: false }, expected: false },
    { name: "a banned one", offer: { banned: true }, expected: false },
    { name: "a premium one", offer: { is_premium: true }, expected: false },
    {
      name: "one that Google doesn't take",
      offer: { google_workspace_available: false },
      expected: false,
    },
  ])("says $expected for $name", async ({ expected, offer }) => {
    inboxkit.offers.set("getacme.com", offer);

    await expect(canBuyDomain("getacme.com")).resolves.toBe(expected);
  });

  it("doesn't take a domain that InboxKit says too little about, or another one", async () => {
    answer(() => Response.json({ domains: [{ available: true, name: "getacme.com" }] }));
    await expect(canBuyDomain("getacme.com")).resolves.toBe(false);

    answer(() => Response.json({ domains: [] }));
    await expect(canBuyDomain("getacme.com")).resolves.toBe(false);
  });
});

describe("registerDomain", () => {
  it("returns the id of the domain it paid for", async () => {
    const id = await registerDomain(ORDER);

    expect(inboxkit.domains.get(id)).toMatchObject({ name: "getacme.com" });
  });
});
