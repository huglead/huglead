import type { SentFacts } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addComment,
  findOwnComment,
  likePost,
  listPostsOf,
  readPost,
} from "../../../../src/engine/vendors/unipile-linkedin.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";
import { ONE_PAGE, pageAt, type PagedBy } from "../../../helpers/unipile-pages.js";

const TEXT = "Same here.\n\nHappy to compare notes.";
const SINCE = new Date("2026-12-28T12:00:00.000Z");
const BEFORE = "2026-12-28T12:00:00.000Z";
const AFTER = "2026-12-28T12:00:01.000Z";
const OWN = { id: "comment_1", created_at: AFTER, is_sender: true, text: TEXT };
const THEIRS = { id: "comment_2", created_at: AFTER, is_sender: false, text: TEXT };
const SEARCH = { isTaken: async () => false, otherTexts: [], since: SINCE, text: TEXT };
const PER_PAGE = 20;
const FOUND = {
  messageId: null,
  sentFrom: null,
  threadId: null,
  unipileMessageId: "comment_1",
};

let requests: Request[];

function answer(respond: (url: URL) => Response): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return respond(new URL(request.url));
  });
}

function listing(
  pages: ReadonlyArray<readonly object[]>,
  pagedBy?: PagedBy,
  total?: number | null,
): void {
  answer(({ searchParams }) => pageAt(searchParams, pages, pagedBy, total));
}

function theirs(count: number): Array<typeof THEIRS> {
  return Array.from({ length: count }, (_, place) => ({ ...THEIRS, id: `theirs_${place}` }));
}

beforeEach(() => {
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("readPost", () => {
  it("asks for the post of an address and reads Unipile's own id for it", async () => {
    answer(() => Response.json({ id: "post/1", permissions: { can_post_comments: true } }));

    await expect(readPost("acc_1", "activity:73")).resolves.toEqual({
      authorId: null,
      createdAt: null,
      id: "post/1",
      isLiked: false,
      isRepost: false,
      shareUrl: "",
      takesComments: true,
      takesReactions: false,
      text: "",
    });
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc_1/posts/activity%3A73");
  });

  it.each([
    { name: "without an id", post: { permissions: { can_post_comments: true } } },
    { name: "with an empty id", post: { id: "", permissions: { can_post_comments: true } } },
    { name: "without permissions", post: { id: "post_1" } },
    { name: "with an unclear one", post: { id: "post_1", permissions: { can_post_comments: 1 } } },
  ])("doesn't guess for a post $name", async ({ post }) => {
    answer(() => Response.json(post));

    await expect(readPost("acc_1", "activity:73")).rejects.toThrow("can't be read");
  });
});

describe("listPostsOf", () => {
  it("reads whose posts they are, how old, where, and whether they can be liked", async () => {
    const post = {
      author: { id: "p_1" },
      created_at: AFTER,
      id: "post_1",
      is_repost: true,
      permissions: { can_post_comments: false, can_react: true },
      share_url: "https://www.linkedin.com/feed/update/urn:li:activity:73",
      text: "How do you invoice?",
      user_reacted: "linkedin_like",
    };
    answer(() => Response.json({ data: [post, { ...post, id: "post_2", user_reacted: false }] }));

    const read = {
      authorId: "p_1",
      createdAt: new Date(AFTER),
      id: "post_1",
      isLiked: true,
      isRepost: true,
      shareUrl: "https://www.linkedin.com/feed/update/urn:li:activity:73",
      takesComments: false,
      takesReactions: true,
      text: "How do you invoice?",
    };
    await expect(listPostsOf("acc_1", "p/1")).resolves.toEqual([
      read,
      { ...read, id: "post_2", isLiked: false },
    ]);
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc_1/users/p%2F1/posts?limit=10");
  });
});

describe("likePost", () => {
  it("leaves a like, and waits thirty seconds for an answer", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(() => Response.json({ object: "PostReactionAdded" }));

    await likePost("acc_1", "post/1");

    expect(timeout).toHaveBeenCalledExactlyOnceWith(time.THIRTY_SECONDS);
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc_1/posts/post%2F1/reactions");
    await expect(requests[0]?.json()).resolves.toEqual({ reaction: "linkedin_like" });
    timeout.mockRestore();
  });
});

describe("addComment", () => {
  it("posts only the text, and waits thirty seconds for an answer", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(() => Response.json({ id: "comment_1" }, { status: httpStatus.CREATED }));

    await expect(addComment("acc_1", "post/1", TEXT)).resolves.toEqual(FOUND);

    expect(timeout).toHaveBeenCalledWith(time.THIRTY_SECONDS);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc_1/posts/post%2F1/comments");
    await expect(requests[0]?.json()).resolves.toEqual({ text: TEXT });
  });

  it("doesn't call anything but a 201 a posted comment", async () => {
    answer(() => Response.json({ id: "comment_1" }, { status: httpStatus.ACCEPTED }));

    await expect(addComment("acc_1", "post_1", TEXT)).rejects.toMatchObject({
      status: httpStatus.ACCEPTED,
      type: null,
    });
  });
});

describe("findOwnComment", () => {
  it("finds the member's own comment however its lines are broken, on a later page too", async () => {
    listing([[THEIRS], [{ ...OWN, text: "Same here.\r\n\r\n Happy to compare notes. " }]]);

    await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toEqual(FOUND);
    expect(requests).toHaveLength(2);
  });

  it.each([
    { name: "someone else wrote", comment: THEIRS },
    { name: "is older and says something else", comment: { ...OWN, created_at: BEFORE, text: "" } },
  ])("doesn't take one that $name", async ({ comment }) => {
    listing([[comment]]);

    await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toBeNull();
  });

  it("finds the member's own comment after LinkedIn shortened its links", async () => {
    listing([[{ ...OWN, text: "See https://lnkd.in/dA1b2C3 and tell me." }]]);
    const text = "See https://acme.example/invoices/late-payments?ref=huglead\nand tell me.";

    await expect(findOwnComment("acc_1", "post_1", { ...SEARCH, text })).resolves.toEqual(FOUND);
  });

  it.each([
    { name: "says something else", change: { text: "Same here." } },
    { name: "has no text", change: { text: null } },
    { name: "says something else, without a date", change: { created_at: undefined, text: "Hi" } },
    {
      name: "is only a link, like the one looked for",
      change: { text: "https://lnkd.in/dA1b2C3" },
      text: "https://acme.example/invoices",
    },
  ])(
    "doesn't say it isn't there when a newer one of the member's $name",
    async ({ change, text = TEXT }) => {
      listing([[{ ...OWN, ...change }]]);

      await expect(findOwnComment("acc_1", "post_1", { ...SEARCH, text })).rejects.toThrow(
        "may be the one",
      );
    },
  );

  it("goes past an unclear one to the comment itself", async () => {
    listing([[{ ...OWN, id: "comment_3", text: "Congratulations!" }], [OWN]]);

    await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toEqual(FOUND);
  });

  it("doesn't take one that belongs to another message", async () => {
    listing([[OWN, { ...OWN, id: "comment_3" }]]);
    const isTaken = async ({ unipileMessageId }: SentFacts) => unipileMessageId === "comment_1";

    await expect(findOwnComment("acc_1", "post_1", { ...SEARCH, isTaken })).resolves.toEqual({
      ...FOUND,
      unipileMessageId: "comment_3",
    });
  });

  it.each<PagedBy>(["cursor", "offset"])(
    "knows it isn't there under very many only once it read back to the press, by %s",
    async (pagedBy) => {
      const newer = theirs(9).map((comment) => [comment]);
      const older = { ...THEIRS, created_at: BEFORE };
      listing([...newer.slice(0, 3), [THEIRS, older], ...newer], pagedBy);
      await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toBeNull();
      expect(requests).toHaveLength(4);

      listing(newer, pagedBy);
      await expect(findOwnComment("acc_1", "post_1", SEARCH)).rejects.toThrow("too short");
    },
  );

  it.each(ONE_PAGE)(
    "knows from one page that it isn't there only when that holds all of them, with the %s",
    async (pagedBy) => {
      for (const count of [1, PER_PAGE - 1, PER_PAGE]) {
        listing([theirs(count)], pagedBy, count);
        await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toBeNull();

        for (const total of [count + 1, count - 1, 0, null, undefined]) {
          listing([theirs(count)], pagedBy, total);
          await expect(findOwnComment("acc_1", "post_1", SEARCH)).rejects.toThrow("too short");
        }
      }
    },
  );

  it.each<PagedBy>(["cursor", "offset"])(
    "doesn't take the end for the whole while there are said to be more, by %s",
    async (pagedBy) => {
      listing([theirs(3), []], pagedBy, 4);
      await expect(findOwnComment("acc_1", "post_1", SEARCH)).rejects.toThrow("too short");

      listing([theirs(3), []], pagedBy, 3);
      await expect(findOwnComment("acc_1", "post_1", SEARCH)).resolves.toBeNull();
    },
  );

  it("never says it isn't there while it is, wherever it is and whatever became of its text", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 130 }),
        fc.nat({ max: 30 }),
        fc.oneof(fc.constant(TEXT), fc.constant(null), fc.string()),
        fc.integer({ max: PER_PAGE, min: 1 }),
        fc.constantFrom<PagedBy[]>("cursor", "offset", ...ONE_PAGE),
        fc.boolean(),
        async (newer, older, text, perPage, pagedBy, isCounted) => {
          const comments = [
            ...theirs(newer),
            { ...OWN, text },
            ...theirs(older).map(({ id }) => ({
              ...THEIRS,
              id: `older_${id}`,
              created_at: BEFORE,
            })),
          ];
          listing(
            Array.from({ length: Math.ceil(comments.length / perPage) }, (_, page) =>
              comments.slice(page * perPage, (page + 1) * perPage),
            ),
            pagedBy,
            isCounted ? comments.length : null,
          );

          const [outcome] = await Promise.allSettled([findOwnComment("acc_1", "post_1", SEARCH)]);
          expect(outcome).not.toEqual({ status: "fulfilled", value: null });
        },
      ),
    );
  });

  it("fails when a comment doesn't say whose it is", async () => {
    listing([[{ ...OWN, is_sender: undefined }]]);

    await expect(findOwnComment("acc_1", "post_1", SEARCH)).rejects.toThrow("can't be read");
  });
});
