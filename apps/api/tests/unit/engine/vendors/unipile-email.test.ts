import { httpStatus, time } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findSentEmail,
  isFolderOfOwnMail,
  readEmailFacts,
  sendEmail,
} from "../../../../src/engine/vendors/unipile-email.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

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

let requests: Request[];

function answer(respond: (url: URL) => unknown): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return Response.json(respond(new URL(request.url)));
  });
}

function listing(...pages: ReadonlyArray<readonly object[]>): void {
  answer(({ pathname, searchParams }) => {
    if (pathname.endsWith("/folders")) {
      return { data: [{ id: "sent/1", role: "SENT" }] };
    }

    const page = Number(searchParams.get("cursor") ?? "0");
    return {
      data: pages[page] ?? [],
      next_cursor: page + 1 < pages.length ? String(page + 1) : null,
    };
  });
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
    listing([LISTED, { ...LISTED, id: "email_2" }]);

    await expect(
      findSentEmail("acc_1", {
        ...SEARCH,
        isTaken: async ({ unipileMessageId }) => unipileMessageId === "email_1",
      }),
    ).resolves.toMatchObject({ unipileMessageId: "email_2" });
  });

  it("reads on until the last page", async () => {
    listing([{ ...LISTED, subject: "Lunch?" }], [], [LISTED]);

    await expect(findSentEmail("acc_1", SEARCH)).resolves.toMatchObject({
      unipileMessageId: "email_1",
    });
    expect(requests).toHaveLength(4);
  });

  it("finds nothing only when every page was read", async () => {
    listing([{ ...LISTED, subject: null }], [{ ...LISTED, date: SINCE.toISOString() }]);
    await expect(findSentEmail("acc_1", SEARCH)).resolves.toBeNull();

    listing(...Array.from({ length: 10 }, () => []));
    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("too many pages");
  });

  it.each([
    { name: "a date", email: { ...LISTED, date: undefined } },
    { name: "a recipient", email: { ...LISTED, to: null } },
  ])("doesn't say it isn't there when an email comes without $name", async ({ email }) => {
    listing([email]);

    await expect(findSentEmail("acc_1", SEARCH)).rejects.toThrow("Unipile");
  });
});
