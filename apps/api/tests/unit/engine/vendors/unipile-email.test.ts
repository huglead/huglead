import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findSentEmail,
  isFolderOfOwnMail,
  readEmailFacts,
  sendEmail,
} from "../../../../src/engine/vendors/unipile-email.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";
import { ONE_PAGE, pageAt, type PagedBy } from "../../../helpers/unipile-pages.js";

const EMAIL = {
  html: null,
  repliesTo: null,
  sendTo: "tobin@example.com",
  subject: "Hello",
  text: "Hi",
};
const SINCE = new Date("2026-12-28T12:00:00.000Z");
const UNTIL = new Date("2026-12-29T09:30:00.000Z");
const SEARCH = {
  ...EMAIL,
  isListedByDate: true,
  isTaken: async () => false,
  since: SINCE,
  until: UNTIL,
  wanted: null,
};
const LISTED = {
  id: "email_1",
  message_id: "<1@mail.example>",
  date: "2026-12-28T12:00:01.000Z",
  from: [{ email: "ada@example.com" }],
  subject: "Hello",
  to: [{ email: "tobin@example.com" }],
};
const TO_ANOTHER = { ...LISTED, id: "email_3", to: [{ email: "robin@example.com" }] };
const OLDER = { ...LISTED, id: "email_0", date: SINCE.toISOString() };
const PER_PAGE = 50;

let requests: Request[];

function respondWith(respond: (url: URL) => Response): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return respond(new URL(request.url));
  });
}

function answer(respond: () => unknown): void {
  respondWith(() => Response.json(respond()));
}

function listing(
  pages: ReadonlyArray<readonly object[]>,
  pagedBy?: PagedBy,
  total: number | undefined = pages.flat().length,
): void {
  respondWith(({ pathname, searchParams }) =>
    pathname.endsWith("/folders")
      ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: total }] })
      : pageAt(searchParams, pages, pagedBy),
  );
}

function othersSince(count: number): object[] {
  return Array.from({ length: count }, (_, index) => ({
    ...TO_ANOTHER,
    id: `other_${String(index)}`,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ now: UNTIL, toFake: ["Date"] });
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sendEmail", () => {
  it("waits thirty seconds for an answer", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(() => ({ object: "EmailSent", id: "email_1", message_id: "<1@mail.example>" }));

    await expect(sendEmail("acc_1", EMAIL)).resolves.toEqual({
      messageId: "<1@mail.example>",
      sentFrom: null,
      threadId: null,
      unipileMessageId: "email_1",
    });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(time.THIRTY_SECONDS);
    timeout.mockRestore();
  });

  it("asks for no HTML and no tracking", async () => {
    answer(() => ({ object: "EmailSent" }));

    await sendEmail("acc/1", EMAIL);

    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc%2F1/emails/send");
    await expect(requests[0]?.json()).resolves.toEqual({
      plain_text: "Hi",
      subject: "Hello",
      to: [{ email: "tobin@example.com" }],
    });
  });

  it("sends HTML with its plain text, into the thread of an email", async () => {
    answer(() => ({ object: "EmailSent" }));

    await sendEmail("acc_1", { ...EMAIL, html: "<p>Hi</p>", repliesTo: "email_0" });

    await expect(requests[0]?.json()).resolves.toEqual({
      html: "<p>Hi</p>",
      plain_text: "Hi",
      reply_to_provider_id: "email_0",
      subject: "Hello",
      to: [{ email: "tobin@example.com" }],
    });
  });

  it.each([null, {}, { object: "Error" }, "sent"])(
    "doesn't believe an answer that doesn't say so: %j",
    async (body) => {
      answer(() => body);

      await expect(sendEmail("acc_1", EMAIL)).rejects.toMatchObject({ status: httpStatus.OK });
    },
  );
});

describe("readEmailFacts", () => {
  it("reads the thread and the sender without the email's text", async () => {
    answer(() => ({ ...LISTED, thread_id: "thread_1" }));

    await expect(readEmailFacts("acc_1", "email/1")).resolves.toEqual({
      messageId: "<1@mail.example>",
      sentFrom: "ada@example.com",
      threadId: "thread_1",
      unipileMessageId: "email_1",
    });
    expect(requests[0]?.url).toBe(
      "https://api.unipile.com/v2/acc_1/emails/email%2F1?meta_only=true",
    );
  });
});

describe("isFolderOfOwnMail", () => {
  it.each([
    { role: "SENT", expected: true },
    { role: "DRAFTS", expected: true },
    { role: "INBOX", expected: false },
    { role: null, expected: false },
    { role: undefined, expected: false },
  ])("says $expected for the role $role", async ({ expected, role }) => {
    answer(() => ({ object: "EmailFolder", id: "folder/1", name: "Folder", role }));

    await expect(isFolderOfOwnMail("acc_1", "folder/1")).resolves.toBe(expected);
    expect(requests[0]?.url).toBe("https://api.unipile.com/v2/acc_1/folders/folder%2F1");
  });
});

describe("findSentEmail", () => {
  it("goes past an email that belongs to another message", async () => {
    listing([[LISTED, { ...LISTED, id: "email_2" }]]);

    await expect(
      findSentEmail("acc_1", {
        ...SEARCH,
        isTaken: async ({ unipileMessageId }) => unipileMessageId === "email_1",
      }),
    ).resolves.toMatchObject({ unipileMessageId: "email_2" });
  });

  it("reads on until the last page", async () => {
    listing([[{ ...LISTED, id: "email_2", subject: "Lunch?" }], [], [LISTED]]);

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
      unipileMessageId: "email_1",
    });
    expect(requests).toHaveLength(4);
  });

  it("reads on after a short page when the mailbox knows no cursors", async () => {
    listing([othersSince(2), [LISTED]], "offset");

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
      unipileMessageId: "email_1",
    });
    expect(requests.slice(1).map(({ url }) => new URL(url).searchParams.get("offset"))).toEqual([
      null,
      "2",
    ]);
  });

  it("finds nothing only when every page was read", async () => {
    listing([othersSince(1), []]);
    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();
    listing([othersSince(1), []], "offset");
    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();

    listing(Array.from({ length: 11 }, () => []));
    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
    listing(
      othersSince(11).map((email) => [email]),
      "offset",
    );
    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
  });

  it.each<PagedBy>(["cursor", "offset", ...ONE_PAGE])(
    "finds nothing once it reached an email from before the press: %s",
    async (pagedBy) => {
      listing([[...othersSince(30), OLDER], [LISTED]], pagedBy, 1000);

      await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();
      expect(requests).toHaveLength(2);
    },
  );

  it.each(ONE_PAGE)(
    "believes a page without an older email only when it is the whole folder: %s",
    async (pagedBy) => {
      listing([othersSince(PER_PAGE)], pagedBy);
      await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();

      listing([othersSince(20)], pagedBy, 21);
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
      listing([othersSince(20).map((email) => ({ ...email, id: null }))], pagedBy);
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
      respondWith(({ pathname, searchParams }) =>
        pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT" }] })
          : pageAt(searchParams, [othersSince(20)], pagedBy),
      );
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
    },
  );

  it.each<PagedBy>(["cursor", "offset"])(
    "doesn't believe a list that ends before the folder does, by %s",
    async (pagedBy) => {
      listing([[]], pagedBy, 1);
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
      listing([othersSince(2), othersSince(2)], pagedBy, 3);
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
    },
  );

  it("isn't stopped by an older email without a readable recipient", async () => {
    listing([[{ ...OLDER, to: [{ display_name: "Undisclosed recipients" }] }]]);

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();
  });

  it.each([
    { name: "without a date", email: { ...LISTED, date: undefined } },
    { name: "without a recipient", email: { ...LISTED, to: null } },
    { name: "with an empty list of recipients", email: { ...LISTED, to: [] } },
    { name: "without its subject", email: { ...LISTED, subject: null } },
    { name: "with a changed subject", email: { ...LISTED, subject: "[Acme] Hello" } },
  ])("doesn't say it isn't there when an email comes $name", async ({ email }) => {
    listing([[email]]);

    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("Unipile");
  });

  describe("when its text has to be the same", () => {
    const search = { ...SEARCH, wanted: { otherTexts: [], text: "Does Thursday\nwork?" } };
    const QUOTE = "\n\nOn 28 Dec 2026, Tobin wrote:\n> Tell me more";

    function listingTexts(texts: ReadonlyArray<string | null>, listed: object = {}): void {
      const emails = texts.map((_text, index) => ({
        ...LISTED,
        id: `email_${String(index)}`,
        ...listed,
      }));
      respondWith(({ pathname, searchParams }) => {
        const index = emails.findIndex(({ id }) => pathname.endsWith(`/emails/${id}`));

        if (index !== -1) {
          return Response.json({ ...emails[index], body_plain: texts[index] });
        }

        return pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: texts.length }] })
          : pageAt(searchParams, [emails]);
      });
    }

    it.each([
      ["wrapped in another way", "Does Thursday work?\r\n"],
      ["with what it answers below", `Does Thursday work?${QUOTE}`],
    ])("finds it %s, also behind another one", async (_how, text) => {
      listingTexts(["Or Friday?", text]);

      await expect(findSentEmail("acc_1", search)).resolves.toMatchObject({
        unipileMessageId: "email_1",
      });
    });

    it.each([
      ["with other words", "Or Friday?"],
      ["with more words", "Does Thursday work? Or Friday?"],
      ["without a readable text", null],
    ])("can't tell from an email %s", async (_which, text) => {
      listingTexts([text]);

      await expect(findSentEmail("acc_1", search)).rejects.toThrow("may be the one looked for");
    });

    it.each([
      { otherTexts: ["Or Friday?"], shown: "Or  Friday?", text: "Does Thursday work?" },
      { otherTexts: ["Or Friday?"], shown: `Or Friday?${QUOTE}`, text: "Does Thursday work?" },
      { otherTexts: ["Thursday"], shown: "Thursday", text: "Thursday\n\n> Or Friday?" },
      { otherTexts: ["Thursday\n\n> Or?"], shown: "Thursday\n\n> Or?", text: "Thursday" },
      {
        otherTexts: ["At https://a.example"],
        shown: "At https://a.example",
        text: "At https://b.example",
      },
    ])(
      "goes past what has the words of another answer: $shown for $text",
      async ({ otherTexts, shown, text }) => {
        listingTexts([shown]);

        await expect(
          findSentEmail("acc_1", { ...SEARCH, wanted: { otherTexts, text } }),
        ).resolves.toBeNull();
      },
    );

    it("never takes another answer for its own, nor its own for another, however quoted", async () => {
      const answers = fc.constantFrom("Yes", "No", "Yes\n\n> Thursday?", "Yes\n\n> Friday?");
      await fc.assert(
        fc.asyncProperty(answers, answers, fc.boolean(), async (text, other, isQuoting) => {
          const wanted = { otherTexts: [other], text };
          const outcomes: unknown[] = [];

          for (const written of [text, other]) {
            listingTexts([isQuoting ? `${written}${QUOTE}` : written]);
            const [outcome] = await Promise.allSettled([
              findSentEmail("acc_1", { ...SEARCH, wanted }),
            ]);
            outcomes.push(outcome.status === "rejected" ? "unclear" : outcome.value !== null);
          }

          expect(outcomes[0]).not.toBe(false);
          expect(outcomes[1]).not.toBe(text !== other);
        }),
      );
    });

    it("can't tell from an email without an id to read it by", async () => {
      listingTexts(["Does Thursday work?"], { id: null });

      await expect(findSentEmail("acc_1", search)).rejects.toThrow("may be the one looked for");
    });
  });

  describe("after more emails since the press than it can read", () => {
    const newer = othersSince(10).map((email) => [email]);

    function listingBy(upToPress: ReadonlyArray<readonly object[]>): void {
      respondWith(({ pathname, searchParams }) =>
        pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: 1000 }] })
          : pageAt(searchParams, searchParams.has("before") ? upToPress : newer),
      );
    }

    function askedBefore(): Array<string | null> {
      return requests.map(({ url }) => new URL(url).searchParams.get("before"));
    }

    it.each([
      { before: "2026-12-29T10:30:00.000Z", isListedByDate: true, name: "an hour" },
      { before: "2026-12-31T09:30:00.000Z", isListedByDate: false, name: "two days" },
    ])("reads what was sent until $name after the last press", async (mailbox) => {
      vi.setSystemTime("2027-01-05T12:00:00.000Z");
      const { before, isListedByDate } = mailbox;
      listingBy([[TO_ANOTHER], [LISTED]]);

      await expect(findSentEmail("acc_1", { ...SEARCH, isListedByDate })).resolves.toMatchObject({
        unipileMessageId: "email_1",
      });
      expect(askedBefore()).toEqual([...Array.from({ length: 11 }, () => null), before, before]);
    });

    it("can't say that it isn't there while a part of the time since is unread", async () => {
      vi.setSystemTime("2027-01-05T12:00:00.000Z");

      for (const upToPress of [[[TO_ANOTHER], [OLDER]], [], [[]], [[TO_ANOTHER], []]]) {
        listingBy(upToPress);
        await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
      }
    });

    it("finds a copy that got its date long after the press", async () => {
      vi.setSystemTime("2027-01-05T12:00:00.000Z");
      listing([othersSince(3), [{ ...LISTED, date: "2027-01-04T12:00:00.000Z" }], [OLDER]]);

      await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
        unipileMessageId: "email_1",
      });
    });

    it.each([
      { found: null, name: "with nothing of it", pages: 9 },
      { found: "too short", name: "but not without an end", pages: 10 },
    ])("reads far past the usual five pages, $name", async ({ found, pages }) => {
      listing([...othersSince(pages).map((email) => [email]), [OLDER]], "cursor", 1000);
      const [outcome] = await Promise.allSettled([findSentEmail("acc_1", SEARCH)]);

      expect(outcome).toMatchObject(
        found === null
          ? { status: "fulfilled", value: null }
          : { reason: { message: expect.stringContaining(found) }, status: "rejected" },
      );
    });

    it("keeps an answer unclear that has other words, however late", async () => {
      vi.setSystemTime("2027-01-05T12:00:00.000Z");
      const late = { ...LISTED, body_plain: "PS: Friday", date: "2027-01-04T12:00:00.000Z" };
      respondWith(({ pathname, searchParams }) => {
        if (pathname.endsWith("/emails/email_1")) {
          return Response.json(late);
        }

        return pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: 1000 }] })
          : pageAt(searchParams, [searchParams.has("before") ? [OLDER] : [late, OLDER]]);
      });
      const wanted = { otherTexts: [], text: "Does Thursday work?" };

      await expect(findSentEmail("acc_1", { ...SEARCH, wanted })).rejects.toThrow(
        "may be the one looked for",
      );
    });

    it("can't tell while a later email to them has another subject, except for an answer", async () => {
      vi.setSystemTime("2027-01-05T12:00:00.000Z");
      const written = { ...LISTED, date: "2027-01-04T12:00:00.000Z", subject: "Lunch?" };
      respondWith(({ pathname, searchParams }) =>
        pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: 1000 }] })
          : pageAt(searchParams, [searchParams.has("before") ? [OLDER] : [written, OLDER]]),
      );

      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("may be the one looked for");
      const wanted = { otherTexts: [], text: "Hi" };
      await expect(findSentEmail("acc_1", { ...SEARCH, wanted })).resolves.toBeNull();
    });

    it("can't tell until that time is over, or when it is refused", async () => {
      vi.setSystemTime("2026-12-29T10:29:59.000Z");
      listingBy([[OLDER]]);
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
      expect(askedBefore().every((before) => before === null)).toBe(true);

      vi.setSystemTime("2027-01-05T12:00:00.000Z");
      respondWith(({ pathname, searchParams }) => {
        if (searchParams.has("before")) {
          return Response.json(
            { object: "Error", type: "api/invalid_parameters" },
            { status: httpStatus.BAD_REQUEST },
          );
        }

        return pathname.endsWith("/folders")
          ? Response.json({ data: [{ id: "sent/1", role: "SENT", total_count: 1000 }] })
          : pageAt(searchParams, newer);
      });
      await expect(findSentEmail("acc_1", SEARCH)).rejects.toMatchObject({
        type: "api/invalid_parameters",
      });
    });
  });

  describe("in a mailbox that may list by when an email came into the folder", () => {
    const BY_ARRIVAL = { ...SEARCH, isListedByDate: false };
    const older = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...OLDER, id: `older_${String(index)}` }));

    it("isn't fooled by an old email that was moved there after the press", async () => {
      listing([[...othersSince(3), OLDER], [LISTED]], "cursor", 1000);
      await expect(findSentEmail("acc_1", BY_ARRIVAL)).resolves.toMatchObject({
        unipileMessageId: "email_1",
      });

      listing([[...othersSince(3), ...older(PER_PAGE - 1)]], "offset ignored", 1000);
      await expect(findSentEmail("acc_1", BY_ARRIVAL)).rejects.toThrow("too short");
    });

    it("takes a whole page of older ones for the time before the press", async () => {
      listing([[...othersSince(3), OLDER], older(PER_PAGE), [LISTED]], "cursor", 1000);
      await expect(findSentEmail("acc_1", BY_ARRIVAL)).resolves.toBeNull();
      expect(requests).toHaveLength(3);
    });

    it("knows a folder that it read in full", async () => {
      listing([[...othersSince(3), OLDER]], "offset ignored");
      await expect(findSentEmail("acc_1", BY_ARRIVAL)).resolves.toBeNull();
    });
  });

  it("never says it isn't there while it is, whatever became of its subject", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 300 }),
        fc.nat({ max: 60 }),
        fc.oneof(fc.constant("Hello"), fc.constant(null), fc.string()),
        fc.integer({ max: PER_PAGE, min: 1 }),
        fc.constantFrom<PagedBy[]>("cursor", "offset", ...ONE_PAGE),
        fc.nat({ max: PER_PAGE - 1 }),
        async (newer, older, subject, perPage, pagedBy, movedThere) => {
          const emails = [
            ...othersSince(newer),
            ...Array.from({ length: movedThere }, (_, index) => ({
              ...OLDER,
              id: `moved_${String(index)}`,
            })),
            { ...LISTED, subject },
            ...Array.from({ length: older }, (_, index) => ({
              ...OLDER,
              id: `older_${String(index)}`,
            })),
          ];
          listing(
            Array.from({ length: Math.ceil(emails.length / perPage) }, (_, page) =>
              emails.slice(page * perPage, (page + 1) * perPage),
            ),
            pagedBy,
          );

          const search = { ...SEARCH, isListedByDate: movedThere === 0 };
          const [outcome] = await Promise.allSettled([findSentEmail("acc_1", search)]);
          expect(outcome).not.toEqual({ status: "fulfilled", value: null });
        },
      ),
    );
  });
});
