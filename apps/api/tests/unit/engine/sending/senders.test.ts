import type { SentFacts } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LostMessage,
  MessageSearch,
  SendingFrom,
} from "../../../../src/engine/sending/message-sender.js";
import { senderOf } from "../../../../src/engine/sending/senders.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

const { leadConnection, markKeepsSentMail } = vi.hoisted(() => ({
  leadConnection: { claimRead: vi.fn(), find: vi.fn(async () => null) },
  markKeepsSentMail: vi.fn(),
}));

vi.mock("@huglead/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/db")>()),
  repositories: { leadConnection, sendingAccount: { markKeepsSentMail } },
}));

const ACCOUNT: SendingFrom = {
  id: "a_1",
  keepsSentMail: false,
  provider: "google",
  providerUserId: "ada",
  unipileAccountId: "acc_1",
};

const isThereAlready = async () => false;

const SEARCH: MessageSearch = {
  isTaken: async () => false,
  otherTexts: [],
  since: new Date("2026-12-28T12:00:00.000Z"),
  until: new Date("2026-12-28T12:02:00.000Z"),
};

const EMAIL: LostMessage = {
  channel: "email",
  id: "m_1",
  kind: "first",
  leadId: "l_1",
  organizationId: "o_1",
  personId: null,
  pressId: "press_1",
  sendTo: "tobin@example.com",
  subject: null,
  text: "Hi",
  threadId: null,
};

beforeEach(() => {
  markKeepsSentMail.mockReset();
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("senderOf", () => {
  it("doesn't take a post that can't be found for one without the comment", async () => {
    routeOrigin("https://api.unipile.com", async () =>
      Response.json(
        { object: "Error", type: "provider/resource_not_found" },
        { status: httpStatus.NOT_FOUND },
      ),
    );
    const comment = {
      ...EMAIL,
      channel: "reply" as const,
      sendTo: "https://www.linkedin.com/feed/update/urn:li:activity:7461257878499151234",
    };

    await expect(senderOf(comment).find(ACCOUNT, comment, SEARCH)).rejects.toThrow("Unipile");
  });

  it("neither posts nor looks for a comment at an address without a post's number", async () => {
    const answered = vi.fn(async () => Response.json({}));
    routeOrigin("https://api.unipile.com", answered);
    const comment = {
      ...EMAIL,
      channel: "reply" as const,
      sendTo: "https://www.linkedin.com/posts/tobin",
    };
    const { find, send } = senderOf(comment);

    await expect(send(ACCOUNT, comment, null, isThereAlready)).rejects.toMatchObject({
      failure: "unavailable",
    });
    await expect(find(ACCOUNT, comment, SEARCH)).rejects.toThrow(
      "needs the address of a LinkedIn post",
    );
    expect(answered).not.toHaveBeenCalled();
  });

  it("sends an email without a subject, and finds it", async () => {
    const bodies: unknown[] = [];
    routeOrigin("https://api.unipile.com", async (request) => {
      if (request.method === "POST") {
        bodies.push(await request.json());
        return Response.json({ object: "EmailSent", id: "email_1" });
      }

      const isFolderList = new URL(request.url).pathname.endsWith("/folders");
      return Response.json({
        data: [
          isFolderList
            ? { id: "sent", role: "SENT" }
            : {
                date: "2026-12-28T12:00:01.000Z",
                id: "email_1",
                to: [{ email: "tobin@example.com" }],
              },
        ],
      });
    });
    const { find, send } = senderOf(EMAIL);
    const facts = {
      messageId: null,
      sentFrom: null,
      threadId: null,
      unipileMessageId: "email_1",
    };

    await expect(send(ACCOUNT, EMAIL, null, isThereAlready)).resolves.toEqual(facts);
    expect(bodies).toEqual([{ plain_text: "Hi", subject: "", to: [{ email: EMAIL.sendTo }] }]);
    await expect(find(ACCOUNT, EMAIL, SEARCH)).resolves.toEqual(facts);
  });

  it.each([
    { known: "<1@mail.example>", name: "the send's own" },
    { known: null, name: "the one read afterwards" },
  ])("keeps $name Message-ID beside the thread", async ({ known }) => {
    routeOrigin("https://api.unipile.com", () =>
      Promise.resolve(
        Response.json({
          id: "email_1",
          from: [{ email: "ada@example.com" }],
          message_id: "<2@mail.example>",
          thread_id: "thread_1",
        }),
      ),
    );
    const { complete } = senderOf(EMAIL);
    const facts = {
      messageId: known,
      sentFrom: null,
      threadId: null,
      unipileMessageId: "email_1",
    };

    await expect(complete?.(ACCOUNT, facts)).resolves.toMatchObject({
      messageId: known ?? "<2@mail.example>",
      sentFrom: "ada@example.com",
      threadId: "thread_1",
    });
    await expect(complete?.(ACCOUNT, { ...facts, unipileMessageId: null })).resolves.toBeNull();
  });

  it.each<[string, Partial<SendingFrom>, SentFacts["unipileMessageId"], number]>([
    ["another mailbox by an email it kept", { provider: "imap" }, "email_1", 1],
    ["an unknown mailbox by an email it kept", { provider: null }, "email_1", 1],
    ["nothing by an email that was sent without a copy", { provider: "imap" }, null, 0],
    ["nothing new", { keepsSentMail: true, provider: "imap" }, "email_1", 0],
    ["nothing new of Google", { provider: "google" }, "email_1", 0],
  ])("learns of %s", async (_what, account, unipileMessageId, times) => {
    routeOrigin("https://api.unipile.com", async () => Response.json({ id: "email_1" }));
    const { complete } = senderOf(EMAIL);

    await complete?.(
      { ...ACCOUNT, ...account },
      { messageId: null, sentFrom: null, threadId: null, unipileMessageId },
    );

    expect(markKeepsSentMail).toHaveBeenCalledTimes(times);
  });

  it("learns nothing from a mailbox that can't show what it sent", async () => {
    routeOrigin("https://api.unipile.com", async () =>
      Response.json({ object: "Error" }, { status: httpStatus.NOT_FOUND }),
    );
    const facts = { messageId: null, sentFrom: null, threadId: null, unipileMessageId: "email_1" };

    await expect(
      senderOf(EMAIL).complete?.({ ...ACCOUNT, provider: "imap" }, facts),
    ).rejects.toThrow("Unipile");
    expect(markKeepsSentMail).not.toHaveBeenCalled();
  });

  it.each([
    { name: "in the thread of what it answers", repliesTo: "email_0" },
    { name: "without a thread when the answered email has no id", repliesTo: null },
  ])("sends an answer $name", async ({ repliesTo }) => {
    const bodies: unknown[] = [];
    routeOrigin("https://api.unipile.com", async (request) => {
      bodies.push(await request.json());
      return Response.json({ object: "EmailSent" });
    });
    const answered = { messageId: "<0@mail.example>", threadId: null, unipileMessageId: repliesTo };

    await senderOf(EMAIL).send(
      ACCOUNT,
      { ...EMAIL, subject: "Re: Hello" },
      answered,
      isThereAlready,
    );

    expect(bodies).toEqual([
      {
        plain_text: "Hi",
        subject: "Re: Hello",
        to: [{ email: EMAIL.sendTo }],
        ...(repliesTo !== null && { reply_to_provider_id: repliesTo }),
      },
    ]);
  });

  describe("an email that isn't among the sent ones", () => {
    const find = async (account: Partial<SendingFrom>) =>
      senderOf(EMAIL).find({ ...ACCOUNT, ...account }, EMAIL, SEARCH);

    function listing(sent: readonly object[] = [], total = sent.length): void {
      routeOrigin("https://api.unipile.com", async ({ url }) =>
        Response.json({
          data: new URL(url).pathname.endsWith("/folders")
            ? [{ id: "sent", role: "SENT", total_count: total }]
            : sent,
        }),
      );
    }

    it.each<[string, Partial<SendingFrom>]>([
      ["Google", { provider: "google" }],
      ["Microsoft", { provider: "outlook" }],
      ["a mailbox that kept an earlier one", { keepsSentMail: true, provider: "imap" }],
    ])("never went out from %s", async (_where, account) => {
      listing();
      await expect(find(account)).resolves.toBeNull();
    });

    it.each(["imap", null])("may have gone out from a mailbox at %s", async (provider) => {
      listing();
      await expect(find({ provider })).rejects.toThrow("may keep no copies");
      expect(markKeepsSentMail).not.toHaveBeenCalled();
    });

    it("is only told by an older one where a mailbox lists its emails by date", async () => {
      listing([{ date: "2026-12-28T11:00:00.000Z", id: "email_0" }], 1000);

      await expect(find({ provider: "google" })).resolves.toBeNull();
      await expect(find({ provider: "outlook" })).resolves.toBeNull();
      await expect(find({ keepsSentMail: true, provider: "imap" })).rejects.toThrow("too short");
      await expect(find({ keepsSentMail: true, provider: null })).rejects.toThrow("too short");
    });

    it("is no proof of anything when it is found, since the member may have sent it", async () => {
      listing([
        {
          date: "2026-12-28T12:00:01.000Z",
          id: "email_1",
          to: [{ email: "tobin@example.com" }],
        },
      ]);

      await expect(find({ provider: "imap" })).resolves.toMatchObject({
        unipileMessageId: "email_1",
      });
      expect(markKeepsSentMail).not.toHaveBeenCalled();
    });
  });

  it("neither asks nor looks for a person at an address that isn't a member's", async () => {
    const answered = vi.fn(async () => Response.json({}));
    routeOrigin("https://api.unipile.com", answered);
    const message = {
      ...EMAIL,
      channel: "direct" as const,
      personId: "p_1",
      sendTo: "https://linkedin.com/company/orbit",
    };

    await expect(
      senderOf(message).send(ACCOUNT, message, null, isThereAlready),
    ).rejects.toMatchObject({
      cause: { message: "Only a member's LinkedIn profile can be read" },
      failure: "unavailable",
    });
    expect(answered).not.toHaveBeenCalled();
  });

  it("answers in no chat when the answered message had none", async () => {
    const answer = { ...EMAIL, channel: "direct" as const, kind: "answer" as const };

    await expect(
      senderOf(answer).send(ACCOUNT, answer, null, isThereAlready),
    ).rejects.toMatchObject({
      failure: "unavailable",
    });
  });
});
