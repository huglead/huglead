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
  emailEndsOf,
  hasMoved,
  type LeadSendingFacts,
  leadSendingView,
  mayHaveSent,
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
const MESSAGE: LeadMessageDto = {
  channel: "email",
  sendTo: "robin@orbit.example",
  sent: false,
  subject: "Late payers",
  text: "Hi Robin",
};
const SENT_STATES = ["sending", "unconfirmed", "sent"] as const;
const TODAY = {
  action: null,
  connection: null,
  isSent: false,
  line: null,
  offersConnect: false,
  offersMarkSent: true,
  openAt: MESSAGE.sendTo,
};
const COPY_ONLY = { ...TODAY, offersMarkSent: false, openAt: null };
const SEEN = {
  address: "robin@orbit.example",
  after: null,
  subject: "Late payers",
  text: "Hi Robin",
};

function sendingWith(state: SendingAccountState): SendingDto {
  return {
    accepted: [],
    accounts: [
      { id: null, isSlow: false, kind: "linkedin", name: null, state: "connected" },
      { id: null, isSlow: false, kind: "email", name: null, state },
    ],
    status: "on",
  };
}

function conversationWith(email: Partial<LeadConversationMessageDto>): LeadConversationDto {
  return conversationFixture([
    conversationMessageFixture({ pressId: PRESS_ID, state: "failed", ...email }),
  ]);
}

type Facts = Partial<Omit<LeadSendingFacts, "presses"> & PressFacts>;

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
      presses: { ...NO_PRESSES, email: { isSending, notice } },
      sending: sendingWith("connected"),
      ...facts,
    },
    { ...MESSAGE, ...message },
    status,
  );
}

function pressed(email: Partial<LeadConversationMessageDto>, facts: Facts = {}) {
  return viewOf({ conversation: conversationWith(email), ...facts });
}

describe("the email of a lead before any press", () => {
  it("is sent from the member's own mailbox, or copied", () => {
    expect(viewOf()).toEqual({
      ...COPY_ONLY,
      action: { channel: "email", seen: SEEN, type: "send" },
    });
  });

  it.each<LeadStatus>(["ready", "contacted", "replied", "meeting"])(
    "can be sent to a lead that is %s",
    (status) => {
      expect(viewOf({}, {}, status).action).toEqual({
        channel: "email",
        seen: SEEN,
        type: "send",
      });
    },
  );

  it.each<LeadStatus>(["new", "won", "rejected", "hidden"])(
    "has the buttons of today for a lead that is %s",
    (status) => {
      expect(viewOf({}, {}, status)).toEqual(TODAY);
    },
  );

  it.each<[string, Facts, Partial<LeadMessageDto>]>([
    ["while it isn't known whether Huglead can send", { sending: undefined }, {}],
    ["without the feature", { sending: { status: "off" } }, {}],
    ["without a key for Unipile", { sending: { status: "unavailable" } }, {}],
    ["without a subject", {}, { subject: null }],
    ["once it was sent by hand", {}, { sent: true }],
    ["while a mailbox is being connected", { sending: sendingWith("connecting") }, {}],
  ])("has the buttons of today %s", (_, facts, message) => {
    expect(viewOf(facts, message)).toEqual(TODAY);
  });

  it("has the buttons of today without an address", () => {
    expect(viewOf({}, { sendTo: null })).toEqual({ ...TODAY, openAt: null });
  });

  it("offers to connect a mailbox", () => {
    const linkedInOnly: SendingDto = { accepted: [], accounts: [], status: "on" };

    const connects = { ...TODAY, offersConnect: true, openAt: null };

    expect(viewOf({ sending: sendingWith("not_connected") })).toEqual(connects);
    expect(viewOf({ sending: linkedInOnly })).toEqual(connects);
  });

  it("offers to log in again once the mailbox is signed out", () => {
    expect(viewOf({ sending: sendingWith("signed_out") })).toEqual({
      ...COPY_ONLY,
      action: { channel: "email", type: "reconnect" },
      line: "Your mailbox is signed out.",
    });
  });

  it.each<[string, Facts]>([
    ["the mailbox can't be reached", { sending: sendingWith("unreachable") }],
    ["Unipile doesn't answer", { sending: sendingWith("unavailable") }],
    ["what was sent before can't be read", { conversation: undefined, isUnreadable: true }],
  ])("says that it can't be sent while %s", (_, facts) => {
    expect(viewOf(facts)).toEqual({ ...TODAY, line: "Sending isn't available right now." });
  });

  it("offers nothing to send with before it is known what was sent", () => {
    const conversation = undefined;

    expect(viewOf({ conversation })).toEqual({
      ...COPY_ONLY,
      action: { channel: "email", type: "waiting" },
    });
    expect(viewOf({ conversation, sending: sendingWith("not_connected") })).toEqual(COPY_ONLY);
  });
});

describe("the email of a lead after a press", () => {
  it("is being sent", () => {
    const sending = { ...COPY_ONLY, action: { channel: "email", type: "sending" } };

    expect(viewOf({ isSending: true })).toEqual(sending);
    expect(pressed({ state: "sending" })).toEqual(sending);
  });

  it("is sent, whatever the lead or the mailbox became", () => {
    const sent = { ...COPY_ONLY, isSent: true };
    const conversation = conversationWith({ state: "sent" });

    expect(pressed({ state: "sent" }, { isSending: true })).toEqual(sent);
    expect(viewOf({ conversation }, { sent: true }, "contacted")).toEqual(sent);
    expect(viewOf({ conversation, sending: sendingWith("not_connected") }, {}, "won")).toEqual(
      sent,
    );
  });

  it("has no send button while nobody knows whether it was sent", () => {
    const checking = { ...COPY_ONLY, line: "Checking whether it was sent…" };

    expect(pressed({ state: "unconfirmed" })).toEqual(checking);
    expect(pressed({ state: "unconfirmed" }, { isSending: true })).toEqual(checking);
  });

  it("can be sent again, or marked as sent, when it wasn't found", () => {
    expect(pressed({ state: "not_found" })).toEqual({
      ...COPY_ONLY,
      action: { channel: "email", seen: { ...SEEN, after: PRESS_ID }, type: "send_again" },
      line: "We couldn't find it in your sent mail. Check there before you send it again.",
      offersMarkSent: true,
    });
  });

  it.each<[string, Facts, Partial<LeadMessageDto>]>([
    ["the mailbox can't be reached", { sending: sendingWith("unreachable") }, {}],
    ["the address is gone", {}, { sendTo: null }],
  ])("can't be sent again while %s", (_, facts, message) => {
    const view = viewOf(
      { conversation: conversationWith({ state: "not_found" }), ...facts },
      message,
    );

    expect(view).toMatchObject({ action: null, offersMarkSent: true });
  });

  it("can be looked for again, or marked as sent, when the look-up failed", () => {
    expect(pressed({ state: "unchecked" })).toEqual({
      ...COPY_ONLY,
      action: { channel: "email", type: "check" },
      line: "We couldn't check your sent mail.",
      offersMarkSent: true,
    });
  });

  it.each(["not_found", "unchecked"] as const)(
    "needs the mailbox to be signed in when it is %s",
    (state) => {
      expect(pressed({ state }, { sending: sendingWith("signed_out") })).toMatchObject({
        action: { channel: "email", type: "reconnect" },
        line: "Your mailbox is signed out.",
      });
    },
  );

  it.each(["not_found", "unchecked"] as const)(
    "is left to the reader when it is %s and went from another account",
    (state) => {
      expect(pressed({ canCheck: false, state })).toEqual({
        ...TODAY,
        line: "It isn't clear whether this was sent.",
      });
    },
  );

  it.each([
    ["refused", "Your mail provider refused this email."],
    ["limit_reached", "You've sent 20 emails in the last 24 hours. Try again later."],
    ["unavailable", "Sending isn't available right now."],
  ] as const)(
    "says why nothing was sent when it is %s, and can be tried again",
    (failure, line) => {
      expect(pressed({ failure })).toEqual({
        ...COPY_ONLY,
        action: { channel: "email", seen: { ...SEEN, after: PRESS_ID }, type: "send" },
        line,
      });
      expect(pressed({ failure, state: "not_found" })).toMatchObject({
        action: { type: "send_again" },
        line,
      });
    },
  );

  it.each<Partial<LeadConversationMessageDto>>([
    { sendTo: "old@orbit.example" },
    { subject: "Before" },
    { text: "Before" },
    { failure: null },
  ])("says nothing about a failure of another message: %j", (before) => {
    expect(pressed({ failure: "refused", ...before })).toMatchObject({
      action: { type: "send" },
      line: null,
    });
  });

  it("says that the message changed, before what went wrong earlier", () => {
    const notice = "The message changed. Check it and send again.";

    expect(viewOf({ notice }).line).toBe(notice);
    expect(pressed({ failure: "refused" }, { notice }).line).toBe(notice);
    expect(pressed({ state: "not_found" }, { notice }).line).toBe(notice);
    expect(pressed({ state: "unconfirmed" }, { notice }).line).not.toBe(notice);
  });

  it("still asks to look before sending again when the request itself had failed", () => {
    const notice = "Sending isn't available right now.";

    expect(viewOf({ notice }).line).toBe(notice);
    expect(pressed({ state: "not_found" }, { notice }).line).toBe(
      "We couldn't find it in your sent mail. Check there before you send it again.",
    );
    expect(pressed({ failure: "refused", state: "not_found" }, { notice }).line).toBe(
      "Your mail provider refused this email.",
    );
  });

  it.each([
    ["wrong_address", { ...COPY_ONLY, line: "This address doesn't work." }],
    ["came_back", { ...TODAY, line: "This email came back." }],
    [null, { ...TODAY, line: "This email came back." }],
  ] as const)(
    "blames the address for a bounce only when that is why (%s), and waits for another one",
    (failure, view) => {
      const conversation = conversationWith({ failure, state: "bounced" });

      expect(viewOf({ conversation })).toEqual(view);
      expect(viewOf({ conversation }, { sendTo: "new@orbit.example" })).toEqual({
        ...COPY_ONLY,
        action: {
          channel: "email",
          seen: { ...SEEN, address: "new@orbit.example", after: PRESS_ID },
          type: "send",
        },
      });
    },
  );

  it("isn't mixed up with an answer", () => {
    const answers = [
      conversationMessageFixture({ kind: "answer", state: "unconfirmed" }),
      conversationMessageFixture({ kind: "answer", state: "sent" }),
    ];

    expect(viewOf({ conversation: conversationFixture(answers) }).action).toEqual({
      channel: "email",
      seen: SEEN,
      type: "send",
    });
  });

  it("never has a way to send it while it was or may have been sent", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SENT_STATES),
        fc.constantFrom(...SendingAccountStateSchema.options),
        fc.constantFrom<LeadStatus>("ready", "contacted", "replied", "meeting"),
        fc.boolean(),
        fc.option(fc.string()),
        (state, mailbox, status, isSending, notice) => {
          const view = viewOf(
            {
              conversation: conversationWith({ state }),
              isSending,
              notice,
              sending: sendingWith(mailbox),
            },
            {},
            status,
          );

          expect(["sending", undefined]).toContain(view.action?.type);
          expect(view).toMatchObject({
            offersConnect: false,
            offersMarkSent: false,
            openAt: null,
          });
        },
      ),
    );
  });
});

describe("emailEndsOf", () => {
  const FROM = "ada@acme.example";
  const named = (state: SendingAccountState): SendingDto => ({
    accepted: [],
    accounts: [{ id: null, isSlow: false, kind: "email", name: FROM, state }],
    status: "on",
  });
  const none = conversationFixture([]);
  const address = MESSAGE.sendTo;

  it("names the member's mailbox only while it is connected", () => {
    expect(
      emailEndsOf({ conversation: none, sending: named("connected") }, MESSAGE, false),
    ).toEqual({ from: FROM, to: address });

    for (const sending of [
      named("signed_out"),
      named("not_connected"),
      { status: "off" } as const,
      undefined,
    ]) {
      expect(emailEndsOf({ conversation: none, sending }, MESSAGE, false)).toEqual({
        from: null,
        to: address,
      });
    }
  });

  it("names nobody for a lead without an address", () => {
    expect(
      emailEndsOf({ conversation: undefined, sending: undefined }, { sendTo: null }, false),
    ).toEqual({ from: null, to: null });
  });

  it("names the address a sent email went to, not the lead's newer one", () => {
    const sending = named("connected");
    const newer = { sendTo: "new@orbit.example" };

    expect(
      emailEndsOf({ conversation: conversationWith({ state: "sent" }), sending }, newer, true),
    ).toEqual({ from: null, to: address });
    expect(emailEndsOf({ conversation: none, sending }, newer, true)).toEqual({
      from: null,
      to: "new@orbit.example",
    });
  });
});

describe("offersUndo", () => {
  const sending = sendingWith("connected");

  it("is no longer there once Huglead sent the email", () => {
    const conversation = conversationWith({ state: "sent" });

    expect(offersUndo({ conversation, sending }, MESSAGE)).toBe(false);
    expect(offersUndo({ conversation, sending })).toBe(false);
    expect(offersUndo({ conversation: undefined, sending }, MESSAGE)).toBe(false);
  });

  it("is no longer there once a sequence sent it", () => {
    const conversation = conversationWith({ kind: "step", state: "sent" });

    expect(offersUndo({ conversation, sending }, MESSAGE)).toBe(false);
  });

  it("is there for what was sent by hand", () => {
    const conversation = conversationWith({ state: "failed" });

    expect(offersUndo({ conversation, sending }, MESSAGE)).toBe(true);
    expect(offersUndo({ conversation: conversationFixture([]), sending })).toBe(true);
    expect(
      offersUndo({ conversation: undefined, sending }, { ...MESSAGE, channel: "direct" }),
    ).toBe(true);
    expect(offersUndo({ conversation: undefined, sending: undefined }, MESSAGE)).toBe(true);
    expect(offersUndo({ conversation: undefined, sending: { status: "off" } })).toBe(true);
  });
});

describe("conversationPollMs", () => {
  it.each([
    ["sending", time.FIVE_SECONDS],
    ["unconfirmed", time.FIVE_SECONDS],
    ["sent", time.THIRTY_SECONDS],
    ["received", time.THIRTY_SECONDS],
    ["failed", false],
    ["not_found", false],
    ["unchecked", false],
    ["bounced", false],
  ] as const)("asks again for an email that is %s", (state, every) => {
    expect(conversationPollMs(conversationWith({ state }))).toBe(every);
  });

  it("asks once when nothing was sent", () => {
    expect(conversationPollMs(conversationFixture([]))).toBe(false);
    expect(conversationPollMs(undefined)).toBe(false);
  });
});

describe("hasMoved", () => {
  it("sees a message that is new or has another state", () => {
    const sending = conversationWith({ state: "sending" });

    expect(hasMoved(conversationFixture([]), sending)).toBe(true);
    expect(hasMoved(sending, conversationWith({ state: "sent" }))).toBe(true);
    expect(hasMoved(sending, conversationWith({ canCheck: false, state: "sending" }))).toBe(false);
  });
});

describe("a press that failed", () => {
  it.each([
    new TypeError("Failed to fetch"),
    new SyntaxError("Unexpected end of JSON input"),
    new ApiError("Internal error", httpStatus.INTERNAL_SERVER_ERROR),
    new ApiError("Bad gateway", httpStatus.BAD_GATEWAY),
    new ApiError("Unavailable", httpStatus.SERVICE_UNAVAILABLE),
    new ApiError("Timeout", httpStatus.REQUEST_TIMEOUT),
  ])("may have sent the email after %s", (err) => {
    expect(mayHaveSent(err)).toBe(true);
    expect(sendNotice(err, "email")).toBe("Sending isn't available right now.");
  });

  it("sent nothing when the api turned it away", () => {
    const changed = new ApiError(errors.MESSAGE_CHANGED, httpStatus.CONFLICT);
    const tooMany = new ApiError("Too many requests", httpStatus.TOO_MANY_REQUESTS);

    expect(mayHaveSent(changed)).toBe(false);
    expect(sendNotice(changed, "email")).toBe("The message changed. Check it and send again.");
    expect(mayHaveSent(tooMany)).toBe(false);
    expect(sendNotice(tooMany, "email")).toBe("Sending isn't available right now.");
    expect(sendNotice(null, "email")).toBeNull();
  });

  it("says that the sequence is sending to them, and not that the message changed", () => {
    const sending = new ApiError(errors.SEQUENCE_SENDING, httpStatus.CONFLICT);

    expect(mayHaveSent(sending)).toBe(false);
    expect(sendNotice(sending, "direct")).toBe(
      "Huglead is sending to this lead right now. Try again in a minute.",
    );
  });

  it("is unconfirmed until the api says what became of it", () => {
    const answer = conversationMessageFixture({ direction: "incoming", kind: "answer" });
    const before = {
      answering: [{ by: "caller", channel: "email", sendTo: "robin@orbit.example" }],
      connection: { address: "https://linkedin.com/in/robin", isAccepted: true, relation: null },
      messages: [...conversationWith({}).messages, answer],
    } satisfies LeadConversationDto;
    const unsure = {
      ...conversationMessageFixture({ canCheck: false, state: "unconfirmed" }),
      id: expect.any(String),
      occurredAt: expect.any(String),
      pressId: expect.any(String),
    };

    expect(withUnconfirmedFirst(undefined, { channel: "email", seen: SEEN })).toEqual({
      answering: [],
      connection: null,
      messages: [unsure],
    });
    expect(
      withUnconfirmedFirst(before, { channel: "email", seen: { ...SEEN, after: PRESS_ID } }),
    ).toEqual({
      ...before,
      messages: [{ ...unsure, pressId: PRESS_ID }, answer],
    });
  });
});
