import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findSentEmail,
  isFolderOfOwnMail,
  readEmailFacts,
  sendEmail,
} from "../../../../src/engine/vendors/unipile-email.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";
import { pageAt, type PagedBy } from "../../../helpers/unipile-pages.js";

const EMAIL = { repliesTo: null, sendTo: "tobin@example.com", subject: "Hello", text: "Hi" };
const SINCE = new Date("2026-12-28T12:00:00.000Z");
const SEARCH = { ...EMAIL, isTaken: async () => false, since: SINCE };
const LISTED = {
  id: "email_1",
  message_id: "<1@mail.example>",
  date: "2026-12-28T12:00:01.000Z",
  from: [{ email: "ada@example.com" }],
  subject: "Hello",
  to: [{ email: "tobin@example.com" }],
};
const TO_ANOTHER = { ...LISTED, id: "email_3", to: [{ email: "robin@example.com" }] };
const PER_PAGE = 50;

let requests: Request[];

function answer(respond: (url: URL) => unknown): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return Response.json(respond(new URL(request.url)));
  });
}

function listing(pages: ReadonlyArray<readonly object[]>, pagedBy?: PagedBy): void {
  answer(({ pathname, searchParams }) =>
    pathname.endsWith("/folders")
      ? { data: [{ id: "sent/1", role: "SENT" }] }
      : pageAt(searchParams, pages, pagedBy),
  );
}

beforeEach(() => {
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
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
    listing([[{ ...LISTED, subject: "Lunch?" }], [], [LISTED]]);

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
      unipileMessageId: "email_1",
    });
    expect(requests).toHaveLength(4);
  });

  it("reads on after a short page when the mailbox knows no cursors", async () => {
    listing([[TO_ANOTHER, TO_ANOTHER], [LISTED]], "offset");

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
      unipileMessageId: "email_1",
    });
    expect(requests.slice(1).map(({ url }) => new URL(url).searchParams.get("offset"))).toEqual([
      null,
      "2",
    ]);
  });

  it("finds nothing only when every page was read", async () => {
    const pages = [[TO_ANOTHER], [{ ...LISTED, date: SINCE.toISOString() }]];
    listing(pages);
    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();
    listing(pages, "offset");
    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();

    listing(Array.from({ length: 10 }, () => []));
    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
    listing(
      Array.from({ length: 10 }, () => [TO_ANOTHER]),
      "offset",
    );
    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too short");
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

  it("never says it isn't there while it is, whatever became of its subject", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 300 }),
        fc.oneof(fc.constant("Hello"), fc.constant(null), fc.string()),
        fc.integer({ max: PER_PAGE, min: 1 }),
        fc.constantFrom<PagedBy[]>("cursor", "offset"),
        async (newer, subject, perPage, pagedBy) => {
          const emails = [
            ...Array.from({ length: newer }, () => TO_ANOTHER),
            { ...LISTED, subject },
          ];
          listing(
            Array.from({ length: Math.ceil(emails.length / perPage) }, (_, page) =>
              emails.slice(page * perPage, (page + 1) * perPage),
            ),
            pagedBy,
          );

          const [outcome] = await Promise.allSettled([findSentEmail("acc_1", SEARCH)]);
          expect(outcome).not.toEqual({ status: "fulfilled", value: null });
        },
      ),
    );
  });
});
