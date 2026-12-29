import { beforeEach, describe, expect, it, vi } from "vitest";
import { senderOf } from "../../../../src/engine/sending/senders.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

const EMAIL = { sendTo: "tobin@example.com", subject: null, text: "Hi" };

beforeEach(() => {
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("senderOf", () => {
  it("knows no way to send a direct message", () => {
    expect(() => senderOf("direct")).toThrow("can't send on the channel direct");
  });

  it("neither posts nor looks for a comment at an address without a post's number", async () => {
    const answered = vi.fn(async () => Response.json({}));
    routeOrigin("https://api.unipile.com", answered);
    const { find, send } = senderOf("reply");
    const comment = { ...EMAIL, sendTo: "https://www.linkedin.com/posts/tobin" };

    await expect(send("acc_1", comment, null)).rejects.toMatchObject({ failure: "unavailable" });
    await expect(
      find("acc_1", comment, { isTaken: async () => false, since: new Date() }),
    ).rejects.toThrow("needs the address of a LinkedIn post");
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
    const { find, send } = senderOf("email");
    const facts = {
      messageId: null,
      sentFrom: null,
      threadId: null,
      unipileMessageId: "email_1",
    };

    await expect(send("acc_1", EMAIL, null)).resolves.toEqual(facts);
    expect(bodies).toEqual([{ plain_text: "Hi", subject: "", to: [{ email: EMAIL.sendTo }] }]);
    const search = { isTaken: async () => false, since: new Date("2026-12-28T12:00:00.000Z") };
    await expect(find("acc_1", EMAIL, search)).resolves.toEqual(facts);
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
    const { complete } = senderOf("email");
    const facts = {
      messageId: known,
      sentFrom: null,
      threadId: null,
      unipileMessageId: "email_1",
    };

    await expect(complete?.("acc_1", facts)).resolves.toMatchObject({
      messageId: known ?? "<2@mail.example>",
      sentFrom: "ada@example.com",
      threadId: "thread_1",
    });
    await expect(complete?.("acc_1", { ...facts, unipileMessageId: null })).resolves.toBeNull();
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

    await senderOf("email").send("acc_1", { ...EMAIL, subject: "Re: Hello" }, answered);

    expect(bodies).toEqual([
      {
        plain_text: "Hi",
        subject: "Re: Hello",
        to: [{ email: EMAIL.sendTo }],
        ...(repliesTo !== null && { reply_to_provider_id: repliesTo }),
      },
    ]);
  });
});
