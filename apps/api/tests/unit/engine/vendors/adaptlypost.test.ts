import { httpStatus } from "@huglead/shared/constants";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdaptlyPostError,
  createDraft,
  createLoginLink,
  deleteAccount,
  deletePost,
  listAccounts,
  listNewestDrafts,
  publishDraft,
  readPost,
  readStoredPost,
  revokeLoginLink,
  writeDraft,
} from "../../../../src/engine/vendors/adaptlypost.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

const KEY = "adaptly_secret_key";
const FAKE = "http://localhost:24440";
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
      account: { platform: "TWITTER", username: "@ada" },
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

    url = "http://localhost:24441/auth";
    await expect(createLoginLink(LINK_REQUEST)).rejects.toThrow(
      "AdaptlyPost login_link didn't lead to its own login page",
    );
  });
});

describe("what is deleted at AdaptlyPost", () => {
  it.each([
    { name: "an account", path: "social-accounts", run: async () => deleteAccount("a/b") },
    { name: "a login link", path: "connect-links", run: async () => revokeLoginLink("a/b") },
    { name: "a post", path: "social-posts", run: async () => deletePost("a/b") },
  ])("takes $name that is gone for deleted, and nothing else", async ({ path, run }) => {
    let status: number = httpStatus.NOT_FOUND;
    answer(() => Response.json({}, { status }));

    await expect(run()).resolves.not.toBe("publishing");
    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toBe(`https://post.adaptlypost.com/post/api/v1/${path}/a%2Fb`);

    status = httpStatus.FORBIDDEN;
    await expect(run()).rejects.toMatchObject({ status });
  });
});

describe("a post at AdaptlyPost", () => {
  const POSTS = "https://post.adaptlypost.com/post/api/v1/social-posts";
  const ENTRY = { connectionId: "account-1", id: "entry-1", platform: "TWITTER" };

  function answerPost(status: string, entry: object, platforms: object[] = []): void {
    answer(() =>
      Response.json({ id: "p", platforms: [...platforms, { ...ENTRY, ...entry }], status }),
    );
  }

  it("is created as a draft, and published by its id", async () => {
    answer(() => Response.json({ postId: "p/1" }, { status: httpStatus.CREATED }));
    const draft = { accountId: "account-1", text: "Hello" };
    await expect(createDraft({ ...draft, link: null })).resolves.toBe("p/1");
    await createDraft({ ...draft, link: "https://ledger.example/a" });
    answer(() => Response.json({ awaitingApproval: false, postId: "p/1" }));
    await expect(publishDraft("p/1")).resolves.toEqual({ awaitingApproval: false });

    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ["POST", POSTS],
      ["POST", POSTS],
      ["POST", `${POSTS}/p%2F1/publish`],
    ]);
    const body = {
      accountIds: ["account-1"],
      contentType: "TEXT",
      saveAsDraft: true,
      text: "Hello",
      timezone: "UTC",
    };
    await expect(Promise.all(requests.map(async (request) => request.json()))).resolves.toEqual([
      body,
      {
        ...body,
        linkedinConfigs: [{ connectionId: "account-1", link: "https://ledger.example/a" }],
      },
      { publishNow: true, timezone: "UTC" },
    ]);
  });

  describe("as it is stored", () => {
    const LINK = "https://news.example/0";
    const STORED_ENTRY = {
      ...ENTRY,
      linkedinLink: LINK,
      mediaUrls: [],
      text: "Hello",
      threadReplyMediaUrls: [[]],
      updatedAt: "2026-12-28T12:00:04.000Z",
      wordpressStatus: "publish",
    };
    const STORED = {
      createdAt: "2026-12-28T12:00:00.000Z",
      id: "p/1",
      labels: [],
      mediaUrls: [],
      platforms: [STORED_ENTRY],
      status: "DRAFT",
      text: "Hello",
      timezone: "UTC",
      updatedAt: "2026-12-28T12:00:03.000Z",
    };
    const READ = {
      changedAfterMs: 4000,
      createdAt: new Date(STORED.createdAt),
      hasMore: false,
      id: "p/1",
      isDraft: true,
      link: LINK,
      texts: ["Hello", "Hello"],
    };

    it("takes other words alone, and says which it has", async () => {
      answer(() => Response.json(STORED));

      await expect(writeDraft("p/1", "Hello")).resolves.toEqual(["Hello", "Hello"]);
      expect(requests.map(({ method, url }) => [method, url])).toEqual([
        ["PATCH", `${POSTS}/p%2F1`],
      ]);
      await expect(requests[0]?.json()).resolves.toEqual({ text: "Hello" });
    });

    it.each([
      ["no words", { ...STORED, platforms: [{}], text: null }],
      ["no networks", { ...STORED, platforms: undefined }],
      ["nothing", null],
    ])("says no words when the answer to other words has %s", async (_name, body) => {
      answer(() => Response.json(body));

      await expect(writeDraft("p/1", "Hello")).resolves.toEqual([]);
    });

    it("is read by its id, and is nothing when it is gone", async () => {
      const entry = { ...STORED_ENTRY, linkedinLink: "", text: undefined };
      answer(() => Response.json({ ...STORED, platforms: [entry], status: "PENDING", text: null }));
      await expect(readStoredPost("p/1")).resolves.toEqual({
        ...READ,
        isDraft: false,
        link: null,
        texts: [],
      });
      expect(requests.map(({ method, url }) => [method, url])).toEqual([["GET", `${POSTS}/p%2F1`]]);

      answer(() => Response.json({}, { status: httpStatus.NOT_FOUND }));
      await expect(readStoredPost("p/1")).resolves.toBeNull();
    });

    it("is listed among the newest drafts", async () => {
      answer(() => Response.json({ hasMore: true, posts: [STORED], total: 101 }));

      await expect(listNewestDrafts(100)).resolves.toEqual({ hasMore: true, posts: [READ] });
      expect(requests.map(({ method, url }) => [method, url])).toEqual([
        ["GET", `${POSTS}?limit=100&offset=100&sortOrder=NEWEST&statuses=DRAFT`],
      ]);
    });

    it.each([
      ["a picture", { mediaUrls: ["https://media.example/a.png"] }],
      ["no network", { platforms: [] }],
      ["two networks", { platforms: [STORED_ENTRY, STORED_ENTRY] }],
      ["a comment", { platforms: [{ ...STORED_ENTRY, firstComment: "Mine." }] }],
      ["a reply's picture", { platforms: [{ ...STORED_ENTRY, threadReplyMediaUrls: [["a"]] }] }],
      ["something new", { somethingNew: { any: "thing" } }],
    ])("has more than words with %s", async (_name, more) => {
      answer(() => Response.json({ ...STORED, ...more }));

      await expect(readStoredPost("p/1")).resolves.toMatchObject({ hasMore: true });
    });

    it.each(["createdAt", "platforms", "updatedAt"])(
      "can't be read without its %s",
      async (missing) => {
        answer(() => Response.json({ ...STORED, [missing]: undefined }));

        await expect(readStoredPost("p/1")).rejects.toThrow("gave an answer that can't be read");
      },
    );
  });

  it.each([
    ["DRAFT", "PENDING", { state: "draft" }],
    ["SCHEDULED", "PENDING", { state: "waiting" }],
    ["PENDING", "PENDING", { state: "waiting" }],
    ["PUBLISHING", "PUBLISHING", { state: "waiting" }],
    ["AWAITING_MANUAL", "AWAITING_MANUAL", { state: "waiting" }],
    ["COMPLETED", "SOMETHING_NEW", { state: "waiting" }],
    ["FAILED", "FAILED", { detail: null, state: "failed" }],
  ])("that is %s, with its network %s, is read as %j", async (status, entry, expected) => {
    answerPost(status, { status: entry });

    await expect(readPost("p", "x")).resolves.toEqual(expected);
  });

  it("is out as soon as its own network took it, whatever the post says", async () => {
    const publishedAt = "2026-12-28T12:00:00.000+01:00";
    const failed = { ...ENTRY, errorMessage: "No.", platform: "LINKEDIN", status: "FAILED" };
    answerPost(
      "DRAFT",
      { postUrl: "https://x.com/ada/status/1", publishedAt, status: "PUBLISHED" },
      [failed],
    );

    await expect(readPost("p", "x")).resolves.toEqual({
      postedAt: new Date(publishedAt),
      postUrl: "https://x.com/ada/status/1",
      state: "published",
    });
    await expect(readPost("p", "linkedin")).resolves.toEqual({ state: "draft" });
  });

  it.each(["javascript:alert(1)", "not an address", 7, null])(
    "links nowhere when its address is %j",
    async (postUrl) => {
      answerPost("COMPLETED", { postUrl, publishedAt: "soon", status: "PUBLISHED" });

      await expect(readPost("p", "x")).resolves.toEqual({
        postedAt: expect.any(Date),
        postUrl: null,
        state: "published",
      });
    },
  );

  it("names why its network refused it, without control characters and cut", async () => {
    answerPost("FAILED", { errorMessage: `No\u0000${"o".repeat(300)}`, status: "FAILED" });

    await expect(readPost("p", "x")).resolves.toEqual({
      detail: `No${"o".repeat(198)}`,
      state: "failed",
    });
  });

  it("is nothing when it is gone, and an answer that can't be read is a failure", async () => {
    answer(() => Response.json({}, { status: httpStatus.NOT_FOUND }));
    await expect(readPost("p", "x")).resolves.toBeNull();
    answer(() => Response.json({ status: "COMPLETED" }));
    await expect(readPost("p", "x")).rejects.toThrow("gave an answer that can't be read");
  });

  it("isn't deleted while it is published", async () => {
    answer(() => Response.json({}, { status: httpStatus.CONFLICT }));

    await expect(deletePost("p")).resolves.toBe("publishing");
  });

  it.each([
    {
      name: "the first issue that isn't a warning",
      body: {
        issues: [
          { message: "Links are broken apart.", severity: "WARNING" },
          { message: "Too long.", severity: "ERROR" },
        ],
        message: "Validation failed",
      },
      detail: "Too long.",
    },
    { name: "its first message", body: { message: ["Bad text", "Bad link"] }, detail: "Bad text" },
    { name: "nothing", body: { issues: "none", message: 7 }, detail: null },
  ])("is refused with $name, which no log shows", async ({ body, detail }) => {
    answer(() =>
      Response.json(body, { headers: { "Retry-After": "90" }, status: httpStatus.BAD_REQUEST }),
    );
    const err: unknown = await publishDraft("p").catch((reason: unknown) => reason);

    expect(err).toMatchObject({
      message: "AdaptlyPost post_publish answered HTTP 400",
      retryAfterSeconds: 90,
      status: httpStatus.BAD_REQUEST,
    });
    expect(err instanceof AdaptlyPostError && err.detail).toBe(detail);
    expect(inspect(err)).not.toMatch(/Too long|Bad text/);
  });
});
