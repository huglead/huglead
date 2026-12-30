import { httpStatus } from "@huglead/shared/constants";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdaptlyPostError,
  createLoginLink,
  deleteAccount,
  listAccounts,
  revokeLoginLink,
} from "../../../../src/engine/vendors/adaptlypost.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

const KEY = "adaptly_secret_key";
const FAKE = "http://localhost:33440";
const ACCOUNT = {
  displayName: "Ada Lovelace",
  id: "account-1",
  platform: "LINKEDIN",
  status: "active",
  username: "ada",
};
const LINK_REQUEST = {
  name: "attempt-1",
  network: "linkedin",
  returnUrl: "https://huglead.com/acme/free-content?state=s_1",
} as const;

let requests: Request[];

function answer(response: () => Response | Promise<Response>, origin?: string): void {
  routeOrigin(origin ?? "https://post.adaptlypost.com", async (request) => {
    requests.push(request);
    return response();
  });
}

beforeEach(() => {
  env.ADAPTLYPOST_API_KEY = KEY;
  env.ADAPTLYPOST_BASE_URL = undefined;
  requests = [];
  installFetchRoutes();
});

afterEach(() => {
  env.ADAPTLYPOST_API_KEY = undefined;
  env.ADAPTLYPOST_BASE_URL = undefined;
  vi.unstubAllGlobals();
});

describe("listAccounts", () => {
  it("sends the key in the header alone", async () => {
    answer(() => Response.json({ accounts: [] }));

    await expect(listAccounts()).resolves.toEqual([]);

    const [request] = requests;
    expect(request?.url).toBe("https://post.adaptlypost.com/post/api/v1/social-accounts");
    expect(request?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(request?.headers.get("content-type")).toBeNull();
  });

  it.each([
    { name: "LinkedIn by the person's name", account: {}, expected: "Ada Lovelace" },
    {
      name: "LinkedIn by the username when there is no name",
      account: { displayName: " " },
      expected: "ada",
    },
    { name: "X by its handle", account: { platform: "TWITTER" }, expected: "@ada" },
    {
      name: "a handle with its own @ once",
      account: { platform: "INSTAGRAM", username: "@ada" },
      expected: "@ada",
    },
    {
      name: "X by the name when there is no handle",
      account: { platform: "TWITTER", username: null },
      expected: "Ada Lovelace",
    },
    {
      name: "nothing when AdaptlyPost names nothing",
      account: { displayName: undefined, username: 7 },
      expected: null,
    },
  ])("names $name", async ({ account, expected }) => {
    answer(() => Response.json({ accounts: [{ ...ACCOUNT, ...account }] }));

    await expect(listAccounts()).resolves.toMatchObject([{ id: "account-1", name: expected }]);
  });

  it.each([
    { status: "active", expected: "active" },
    { status: "unauthorized", expected: "signed_out" },
    { status: "something_new", expected: "signed_out" },
  ])("reads the status $status as $expected", async ({ expected, status }) => {
    answer(() => Response.json({ accounts: [{ ...ACCOUNT, status }] }));

    await expect(listAccounts()).resolves.toMatchObject([{ status: expected }]);
  });

  it.each([
    { name: "text", response: () => new Response("<html>") },
    { name: "no list", response: () => Response.json({}) },
    { name: "an account without an id", response: () => Response.json({ accounts: [{}] }) },
  ])("throws on an answer that holds $name", async ({ response }) => {
    answer(response);

    await expect(listAccounts()).rejects.toThrow(
      "AdaptlyPost accounts gave an answer that can't be read",
    );
  });
});

describe("a request that fails", () => {
  it.each([
    {
      name: "with its code",
      body: JSON.stringify({ code: "permission_denied", message: "Ada Lovelace can't do that" }),
      message: "AdaptlyPost accounts answered HTTP 403, permission_denied",
    },
    { name: "without a code", body: "{}", message: "AdaptlyPost accounts answered HTTP 403" },
    { name: "that isn't JSON", body: "Ada", message: "AdaptlyPost accounts answered HTTP 403" },
  ])("names an answer $name, and nothing AdaptlyPost wrote", async ({ body, message }) => {
    answer(() => new Response(body, { status: httpStatus.FORBIDDEN }));

    const err: unknown = await listAccounts().catch((reason: unknown) => reason);

    expect(err).toBeInstanceOf(AdaptlyPostError);
    expect(err).toMatchObject({ message, status: httpStatus.FORBIDDEN });
    expect(inspect(err)).not.toMatch(/Ada Lovelace|adaptly_secret_key/);
  });

  it("says when AdaptlyPost can't be reached", async () => {
    answer(async () => Promise.reject(new TypeError("fetch failed")));

    await expect(listAccounts()).rejects.toMatchObject({
      message: "AdaptlyPost accounts could not be reached",
      status: null,
    });
  });

  it.each([undefined, "ключ"])("sends nothing with the key %s", async (key) => {
    env.ADAPTLYPOST_API_KEY = key;
    answer(() => Response.json({ accounts: [] }));

    await expect(listAccounts()).rejects.toThrow("needs an API key that fits in a header");
    expect(requests).toEqual([]);
  });
});

describe("createLoginLink", () => {
  it("follows the login page of the test server, on that server alone", async () => {
    env.ADAPTLYPOST_BASE_URL = `${FAKE}/post/api/v1`;
    let url = `${FAKE}/auth/connect/token-1/LINKEDIN/start`;
    answer(() => Response.json({ startUrls: [{ platform: "LINKEDIN", url }], token: "t" }), FAKE);

    await expect(createLoginLink(LINK_REQUEST)).resolves.toEqual({ token: "t", url });

    url = "http://localhost:33441/auth";
    await expect(createLoginLink(LINK_REQUEST)).rejects.toThrow(
      "AdaptlyPost login_link didn't lead to its own login page",
    );
  });
});

describe("what is deleted at AdaptlyPost", () => {
  it.each([
    { name: "an account", path: "social-accounts", run: async () => deleteAccount("a/b") },
    { name: "a login link", path: "connect-links", run: async () => revokeLoginLink("a/b") },
  ])("takes $name that is gone for deleted, and nothing else", async ({ path, run }) => {
    let status: number = httpStatus.NOT_FOUND;
    answer(() => Response.json({}, { status }));

    await expect(run()).resolves.toBeUndefined();
    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toBe(`https://post.adaptlypost.com/post/api/v1/${path}/a%2Fb`);

    status = httpStatus.FORBIDDEN;
    await expect(run()).rejects.toMatchObject({ status });
  });
});
