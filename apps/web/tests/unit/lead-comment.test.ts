import { errors, httpStatus, time } from "@huglead/shared/constants";
import {
  type LeadConversationDto,
  type LeadConversationMessageDto,
  type LeadMessageDto,
  type LeadStatus,
  type SendingAccountState,
  SendingAccountStateSchema,
  type SendingDto,
} from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  conversationPollMs,
  type LeadSendingFacts,
  leadSendingView,
  offersUndo,
  type PressFacts,
  sendNotice,
  withUnconfirmedFirst,
} from "../../src/lib/lead-sending";
import {
  conversationFixture,
  conversationMessageFixture,
  NO_PRESSES,
} from "../support/conversation-fixture";

const PRESS_ID = "0d3a9c0e-6c51-4f39-9d5f-7f4c6f0f9a01";
const POST = "https://www.linkedin.com/posts/robin_studio-activity-7312345678901234567-AbCd";
const OTHER_POST = "https://www.linkedin.com/feed/update/urn:li:activity:7399999999999999999";
const SAME_POST = "https://www.linkedin.com/feed/update/urn:li:activity:7312345678901234567";
const ON_X = "https://x.com/robin/status/73";
const MESSAGE: LeadMessageDto = {
  channel: "reply",
  sendTo: POST,
  sent: false,
  subject: null,
  text: "Same here.",
};
const SEEN = { address: POST, after: null, text: "Same here." };
const POST_COMMENT = { channel: "reply", seen: SEEN, type: "send" };
const TODAY = {
  action: null,
  connection: null,
  isSent: false,
  line: null,
  offersConnect: false,
  offersMarkSent: true,
  openAt: POST,
};
const COPY_ONLY = { ...TODAY, offersMarkSent: false, openAt: null };
const PRESSED = { ...COPY_ONLY, openAt: POST };
const NOT_FOUND = "We couldn't find it under the post. Check there before you post it again.";
const MAY_BE_POSTED = ["sending", "unconfirmed", "sent"] as const;

type Facts = Partial<Omit<LeadSendingFacts, "presses"> & PressFacts>;

function sendingWith(state: SendingAccountState): SendingDto {
  return {
    accepted: [],
    accounts: [
      { id: null, isSlow: false, kind: "linkedin", name: null, state },
      { id: null, isSlow: false, kind: "email", name: null, state: "connected" },
    ],
    status: "on",
  };
}

function conversationWith(comment: Partial<LeadConversationMessageDto>): LeadConversationDto {
  return conversationFixture([
    conversationMessageFixture({
      channel: "reply",
      pressId: PRESS_ID,
      sendTo: POST,
      state: "failed",
      subject: null,
      text: "Same here.",
      ...comment,
    }),
  ]);
}

function viewOf(
  { isSending = false, notice = null, ...facts }: Facts = {},
  message: Partial<LeadMessageDto> = {},
  status: LeadStatus = "ready",
) {
  return leadSendingView(
    {
      conversation: conversationFixture([]),
      isReadingConnection: false,
      isUnreadable: false,
      presses: {
        ...NO_PRESSES,
        email: { isSending: true, notice: "Not this" },
        reply: { isSending, notice },
      },
      sending: sendingWith("connected"),
      ...facts,
    },
    { ...MESSAGE, ...message },
    status,
  );
}

function pressed(comment: Partial<LeadConversationMessageDto>, facts: Facts = {}) {
  return viewOf({ conversation: conversationWith(comment), ...facts });
}

describe("the public reply of a lead before any press", () => {
  it("is posted on a LinkedIn post from the member's own account, or copied", () => {
    expect(viewOf()).toEqual({ ...COPY_ONLY, action: POST_COMMENT });
  });

  it.each<[string, Partial<LeadMessageDto>]>([
    ["to the lead's own comment", { sendTo: `${OTHER_POST}?commentUrn=73` }],
    ["at an address without a known number", { sendTo: "https://www.linkedin.com/posts/robin" }],
    ["on another site", { sendTo: ON_X }],
    ["with a name after an @", { text: "Ask @robin about it." }],
    ["once it was sent by hand", { sent: true }],
  ])("has the buttons of today %s, from the start", (_, message) => {
    const today = { ...TODAY, openAt: message.sendTo ?? POST };

    expect(viewOf({}, message)).toEqual(today);
    expect(viewOf({ conversation: undefined }, message)).toEqual(today);
    expect(viewOf({ sending: sendingWith("not_connected") }, message)).toEqual(today);
  });

  it.each<[string, Facts]>([
    ["without the feature", { sending: { status: "off" } }],
    ["while LinkedIn is being connected", { sending: sendingWith("connecting") }],
  ])("has the buttons of today %s", (_, facts) => {
    expect(viewOf(facts)).toEqual(TODAY);
  });

  it("offers to connect LinkedIn, or to log in again", () => {
    expect(viewOf({ sending: sendingWith("not_connected") })).toEqual({
      ...TODAY,
      offersConnect: true,
      openAt: null,
    });
    expect(viewOf({ sending: sendingWith("signed_out") })).toEqual({
      ...COPY_ONLY,
      action: { channel: "reply", type: "reconnect" },
      line: "Your LinkedIn is signed out.",
    });
  });

  it("offers nothing to post with before it is known what was posted", () => {
    expect(viewOf({ conversation: undefined })).toEqual({
      ...COPY_ONLY,
      action: { channel: "reply", type: "waiting" },
    });
  });
});

describe("the public reply of a lead after a press", () => {
  it("is being posted", () => {
    const posting = { ...COPY_ONLY, action: { channel: "reply", type: "sending" } };

    expect(viewOf({ isSending: true })).toEqual(posting);
    expect(pressed({ state: "sending" })).toEqual(posting);
  });

  it("says where answers show once it is posted, beside the post it went to", () => {
    const sent = {
      ...PRESSED,
      isSent: true,
      line: "Answers to comments show on LinkedIn, not here.",
    };

    expect(pressed({ state: "sent" })).toEqual(sent);
    expect(
      viewOf({ conversation: conversationWith({ state: "sent" }) }, { sendTo: ON_X, sent: true }),
    ).toEqual(sent);
  });

  it.each([
    ["comments_closed", "Comments are closed on this post."],
    ["post_gone", "This post is gone."],
  ] as const)("is left to the reader when it is %s, and says why", (failure, line) => {
    const byHand = { ...TODAY, line };

    expect(pressed({ failure })).toEqual(byHand);
    expect(pressed({ failure, state: "not_found" })).toEqual(byHand);
    expect(viewOf({ conversation: conversationWith({ failure }) }, { text: "New" })).toEqual(
      byHand,
    );
    expect(
      viewOf({ conversation: conversationWith({ failure }) }, { sendTo: OTHER_POST }),
    ).toMatchObject({ action: { type: "send" }, line: null });
  });

  it.each([
    ["refused", "LinkedIn refused this comment."],
    ["limit_reached", "You've posted 20 comments in the last 24 hours. Try again later."],
    ["unavailable", "Sending isn't available right now."],
  ] as const)("can be tried again, or done by hand, when it is %s", (failure, line) => {
    expect(pressed({ failure })).toEqual({
      ...TODAY,
      action: { ...POST_COMMENT, seen: { ...SEEN, after: PRESS_ID } },
      line,
    });
  });

  it("has no post button while nobody knows whether it was posted, only the post", () => {
    expect(pressed({ state: "unconfirmed" })).toEqual({
      ...PRESSED,
      line: "Checking whether it was sent…",
    });
    expect(pressed({ state: "unchecked" })).toEqual({
      ...PRESSED,
      action: { channel: "reply", type: "check" },
      line: "We couldn't check the comments on this post.",
      offersMarkSent: true,
    });
  });

  it("can be posted again, or marked as sent, when it wasn't found", () => {
    expect(pressed({ state: "not_found" })).toEqual({
      ...PRESSED,
      action: { ...POST_COMMENT, seen: { ...SEEN, after: PRESS_ID }, type: "send_again" },
      line: NOT_FOUND,
      offersMarkSent: true,
    });
  });

  it("shows the post it was pressed for, not the lead's newer one", () => {
    const conversation = conversationWith({ state: "not_found" });

    expect(viewOf({ conversation }, { sendTo: OTHER_POST })).toMatchObject({
      action: { seen: { address: OTHER_POST } },
      openAt: POST,
    });
  });

  it("can go on another post while nobody knows about the last one, and only there", () => {
    const conversation = conversationWith({ state: "unchecked" });

    expect(viewOf({ conversation }, { sendTo: OTHER_POST })).toEqual({
      ...COPY_ONLY,
      action: { ...POST_COMMENT, seen: { ...SEEN, address: OTHER_POST, after: PRESS_ID } },
    });
    expect(viewOf({ conversation }, { sendTo: SAME_POST })).toMatchObject({
      action: { type: "check" },
      openAt: POST,
    });
    expect(viewOf({ conversation }, { sendTo: null })).toMatchObject({ action: { type: "check" } });
    expect(
      viewOf(
        { conversation: conversationWith({ canCheck: false, state: "unchecked" }) },
        { sendTo: OTHER_POST },
      ),
    ).toMatchObject({ action: null, line: "It isn't clear whether this was sent." });
  });

  it("can't be posted again once its text has a name after an @", () => {
    const conversation = conversationWith({ state: "not_found" });

    expect(viewOf({ conversation }, { text: "Ask @robin." })).toMatchObject({
      action: null,
      line: NOT_FOUND,
      offersMarkSent: true,
    });
  });

  it("is left to the reader when it went from another account", () => {
    expect(pressed({ canCheck: false, state: "unchecked" })).toEqual({
      ...TODAY,
      line: "It isn't clear whether this was sent.",
    });
  });

  it("isn't mixed up with an email to the same lead", () => {
    const conversation = conversationFixture([conversationMessageFixture({ state: "sent" })]);

    expect(viewOf({ conversation }).action).toEqual(POST_COMMENT);
  });

  it("never has a way to post it while it was or may have been posted", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...MAY_BE_POSTED),
        fc.constantFrom(...SendingAccountStateSchema.options),
        fc.constantFrom<LeadStatus>("ready", "contacted", "replied", "meeting"),
        fc.boolean(),
        fc.option(fc.string()),
        fc.constantFrom(POST, OTHER_POST),
        (state, account, status, isSending, notice, sendTo) => {
          const conversation = conversationWith({ state });
          const facts = { conversation, isSending, notice, sending: sendingWith(account) };
          const view = viewOf(facts, { sendTo }, status);

          expect(["sending", undefined]).toContain(view.action?.type);
          expect(view).toMatchObject({ offersConnect: false, offersMarkSent: false });
        },
      ),
    );
  });
});

describe("taking back a public reply", () => {
  const sending = sendingWith("connected");
  const none = conversationFixture([]);

  it("is no longer possible once Huglead posted it", () => {
    const conversation = conversationWith({ state: "sent" });

    expect(offersUndo({ conversation, sending }, MESSAGE)).toBe(false);
    expect(offersUndo({ conversation, sending }, { ...MESSAGE, sendTo: ON_X })).toBe(false);
    expect(offersUndo({ conversation: undefined, sending }, MESSAGE)).toBe(false);
    expect(offersUndo({ conversation: undefined, sending }, { ...MESSAGE, sendTo: null })).toBe(
      false,
    );
  });

  it("is possible for one that was posted by hand", () => {
    expect(offersUndo({ conversation: none, sending }, MESSAGE)).toBe(true);
    expect(offersUndo({ conversation: undefined, sending }, { ...MESSAGE, sendTo: ON_X })).toBe(
      true,
    );
  });
});

describe("a press on Post comment that failed", () => {
  it("says so in the words of a comment", () => {
    const changed = new ApiError(errors.MESSAGE_CHANGED, httpStatus.CONFLICT);

    expect(sendNotice(changed, "reply")).toBe("The message changed. Check it and post again.");
  });

  it("is unconfirmed until the api says what became of it", () => {
    const email = conversationMessageFixture({ state: "sent" });
    const { messages } = withUnconfirmedFirst(conversationFixture([email]), {
      channel: "reply",
      seen: SEEN,
    });

    expect(messages).toMatchObject([
      { channel: "reply", sendTo: POST, state: "unconfirmed", subject: null, text: "Same here." },
      email,
    ]);
  });
});

describe("asking again about a comment", () => {
  it("stops once it is posted, because no answer to it can come", () => {
    expect(conversationPollMs(conversationWith({ state: "sent" }))).toBe(false);
    expect(conversationPollMs(conversationWith({ state: "unconfirmed" }))).toBe(time.FIVE_SECONDS);
  });
});
