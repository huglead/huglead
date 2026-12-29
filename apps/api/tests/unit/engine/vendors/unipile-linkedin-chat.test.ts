import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findChatsWith,
  findOwnMessage,
  isWithOnePerson,
  sendInChat,
  startChat,
} from "../../../../src/engine/vendors/unipile-linkedin-chat.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";
import { ONE_PAGE, pageAt, type PagedBy } from "../../../helpers/unipile-pages.js";

const TEXT = "Hi Odalys,\n\nwant to see ours?";
const SINCE = new Date("2026-12-28T12:00:00.000Z");
const BEFORE = "2026-12-28T12:00:00.000Z";
const AFTER = "2026-12-28T12:00:01.000Z";
const OWN = { id: "m_1", is_sender: true, text: TEXT, timestamp: AFTER };
const SEARCH = { isTaken: async () => false, otherTexts: [], since: SINCE, text: TEXT };
const PER_PAGE = 20;

let requests: Request[];

function answerBy(respond: (query: URLSearchParams) => Response): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return respond(new URL(request.url).searchParams);
  });
}

function answer(body: unknown): void {
  answerBy(() => Response.json(body));
}

function listing(
  pages: ReadonlyArray<readonly object[]>,
  pagedBy?: PagedBy,
  total?: number | null,
): void {
  answerBy((query) => pageAt(query, pages, pagedBy, total));
}

beforeEach(() => {
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("sending on LinkedIn", () => {
  it.each([
    ["one id", "m_1", "m_1"],
    ["a list of ids", ["m_1", "m_2"], "m_1"],
    ["an empty list", [], null],
    ["null", null, null],
  ])("starts a chat with one person and reads %s", async (_what, message_id, messageId) => {
    answer({ object: "ChatStarted", chat_id: "chat_1", message_id });

    await expect(startChat("acc_1", "p_1", TEXT)).resolves.toEqual({ chatId: "chat_1", messageId });
    expect(new URL(requests[0]?.url ?? "").pathname).toBe(
      "/v2/acc_1/inboxes/CLASSIC_PRIMARY/chats/send",
    );
    await expect(requests[0]?.json()).resolves.toEqual({ text: TEXT, users_ids: "p_1" });
  });

  it("answers in a chat, and waits thirty seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer({ object: "MessageSent", message_id: "m_2" });

    await expect(sendInChat("acc_1", "chat/1", TEXT)).resolves.toEqual({
      chatId: "chat/1",
      messageId: "m_2",
    });
    expect(new URL(requests[0]?.url ?? "").pathname).toBe("/v2/acc_1/chats/chat%2F1/messages/send");
    expect(timeout).toHaveBeenCalledExactlyOnceWith(time.THIRTY_SECONDS);
    timeout.mockRestore();
  });

  it("doesn't take another answer for a sent message", async () => {
    answer({ object: "ChatStarted" });
    await expect(startChat("acc_1", "p_1", TEXT)).rejects.toMatchObject({ type: null });
  });
});

describe("the chats of a person", () => {
  it("are listed, and none of them proves nothing", async () => {
    answer({ data: [{ chat_id: "chat_1" }, { chat_id: "chat_2" }] });
    await expect(findChatsWith("acc_1", "p_1")).resolves.toEqual(["chat_1", "chat_2"]);

    answer({ data: [] });
    await expect(findChatsWith("acc_1", "p_1")).rejects.toThrow("knows no chat");
  });

  it.each([
    ["1to1", true],
    ["group", false],
    ["channel", false],
  ])(
    "are with one person when they are a %s: %s, asked for three seconds",
    async (type, expected) => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      answer({ object: "Chat", type });

      await expect(isWithOnePerson("acc_1", "chat_1")).resolves.toBe(expected);
      expect(timeout).toHaveBeenCalledExactlyOnceWith(3 * time.ONE_SECOND);
      timeout.mockRestore();
    },
  );
});

describe("findOwnMessage", () => {
  const find = async (...listed: readonly object[]) => {
    listing([listed]);
    return findOwnMessage("acc_1", "chat_1", SEARCH);
  };

  it("finds the text the member sent since the press, uncached", async () => {
    await expect(find({ ...OWN, is_sender: false }, OWN)).resolves.toEqual({
      messageId: null,
      sentFrom: null,
      threadId: "chat_1",
      unipileMessageId: "m_1",
    });
    expect(requests[0]?.headers.get("cache-control")).toBe("no-cache");
    expect([...new URL(requests[0]?.url ?? "").searchParams.keys()]).toEqual(["limit"]);
  });

  it.each<[string, object[]]>([
    ["nothing", []],
    ["the same words of the lead", [{ ...OWN, is_sender: false }]],
    ["the same words from before", [{ ...OWN, timestamp: BEFORE }]],
    ["an event", [{ ...OWN, is_event: true }]],
  ])("proves that it isn't there with %s", async (_what, listed) => {
    await expect(find(...listed)).resolves.toBeNull();
  });

  it("says no only for a message another row holds", async () => {
    listing([[OWN]]);
    const isTaken = vi.fn(async () => true);
    await expect(findOwnMessage("acc_1", "chat_1", { ...SEARCH, isTaken })).resolves.toBeNull();
    expect(isTaken).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ threadId: "chat_1", unipileMessageId: "m_1" }),
    );
  });

  it.each([{ text: "Something else" }, { text: null }])(
    "can't tell with another own message since: %j",
    async (change) => {
      await expect(find({ ...OWN, ...change })).rejects.toThrow("may be the one looked for");
    },
  );

  it.each([
    { found: "m_1", shown: "Book here: https://b.example" },
    { found: null, shown: "Book here: https://a.example" },
    { found: undefined, shown: "Book here: https://lnkd.in/dA1b2C3" },
    { found: null, shown: "Or Friday?" },
  ])("is told from other answers without a copy: $shown", async ({ found, shown }) => {
    listing([[{ ...OWN, text: shown }]]);
    const otherTexts = ["Book here: https://a.example", "Or Friday?"];
    const search = { ...SEARCH, otherTexts, text: "Book here: https://b.example" };

    const [outcome] = await Promise.allSettled([findOwnMessage("acc_1", "chat_1", search)]);

    expect(
      outcome.status === "rejected" ? undefined : (outcome.value?.unipileMessageId ?? null),
    ).toBe(found);
  });

  it("says no only when it read back to the press, in five pages of any length", async () => {
    const theirs = { ...OWN, is_sender: false };
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ max: PER_PAGE, min: 1 }), { maxLength: 7 }),
        fc.constantFrom<PagedBy[]>("cursor", "offset"),
        fc.boolean(),
        async (counts, pagedBy, isThere) => {
          const newer = counts.map((count, page) =>
            Array.from({ length: count }, (_, index) => ({
              ...theirs,
              id: `m_${String(page)}_${String(index)}`,
            })),
          );
          const own = isThere ? [[OWN]] : [];
          listing([...newer, ...own, [{ ...theirs, timestamp: BEFORE }]], pagedBy);

          const [outcome] = await Promise.allSettled([findOwnMessage("acc_1", "chat_1", SEARCH)]);
          expect(outcome).toMatchObject(
            counts.length < 5
              ? { value: isThere ? { unipileMessageId: OWN.id } : null }
              : { status: "rejected" },
          );
        },
      ),
    );
  });

  it.each(ONE_PAGE)("can tell from one page alone only when it holds all: %s", async (pagedBy) => {
    for (const count of [2, PER_PAGE]) {
      const theirs = Array.from({ length: count }, (_, index) => ({
        ...OWN,
        id: `m_${String(index)}`,
        is_sender: false,
      }));
      listing([theirs], pagedBy, count);
      await expect(findOwnMessage("acc_1", "chat_1", SEARCH)).resolves.toBeNull();

      for (const total of [count + 1, null]) {
        listing([theirs], pagedBy, total);
        await expect(findOwnMessage("acc_1", "chat_1", SEARCH)).rejects.toThrow("too short");
      }
    }
  });

  it.each([
    { name: "the first page is refused", refusesAll: true, type: "api/invalid_parameters" },
    {
      name: "it is refused for another reason",
      refusesAll: false,
      type: "api/invalid_auth_format",
    },
    { name: "it is refused without a reason", refusesAll: false, type: null },
  ])("can't tell when $name", async ({ refusesAll, type }) => {
    answerBy((query) =>
      refusesAll || query.has("offset")
        ? Response.json({ object: "Error", type }, { status: httpStatus.BAD_REQUEST })
        : Response.json({ data: [{ ...OWN, is_sender: false }] }),
    );

    await expect(findOwnMessage("acc_1", "chat_1", SEARCH)).rejects.toMatchObject({ type });
  });
});
