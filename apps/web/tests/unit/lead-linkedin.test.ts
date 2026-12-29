import { time } from "@huglead/shared/constants";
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
import { conversationView, preferredChannel } from "../../src/lib/lead-conversation";
import {
  conversationPollMs,
  hasMoved,
  type LeadSendingFacts,
  leadSendingView,
  offersUndo,
  readsConnection,
  withUnconfirmedFirst,
  withUnconfirmedRequest,
} from "../../src/lib/lead-sending";
import {
  conversationFixture,
  conversationMessageFixture,
  IDLE,
  NO_PRESSES,
} from "../support/conversation-fixture";

const PROFILE = "https://linkedin.com/in/odalys";
const OTHER_PROFILE = "https://linkedin.com/in/robin";
const REQUEST_ID = "5c8b43d1-51c2-4f7e-b3a7-0f7c1f0d2a01";
const MESSAGE_ID = "8d2a43d1-51c2-4f7e-b3a7-0f7c1f0d2a02";
const MESSAGE: LeadMessageDto = {
  channel: "direct",
  sendTo: PROFILE,
  sent: false,
  subject: null,
  text: "Hi Odalys",
};
const COPY_ONLY = {
  action: null,
  connection: null,
  isSent: false,
  line: null,
  offersConnect: false,
  offersMarkSent: false,
  openAt: null,
};
const TODAY = { ...COPY_ONLY, offersMarkSent: true, openAt: PROFILE };
const OPENED = { ...COPY_ONLY, openAt: PROFILE };
const SEND = {
  channel: "direct",
  seen: { address: PROFILE, after: null, text: "Hi Odalys" },
  type: "send",
};
const REQUEST = { channel: "request", seen: { address: PROFILE, after: null }, type: "send" };
const STRANGER = "You aren't connected yet.";
const REQUEST_NOT_FOUND =
  "We couldn't find this request on LinkedIn. Check there before you send it again.";

type Relation = NonNullable<LeadConversationDto["connection"]>["relation"];
type Said = Partial<LeadConversationMessageDto>;

function sendingWith(state: SendingAccountState): SendingDto {
  return {
    accepted: [],
    accounts: [{ id: null, isSlow: false, kind: "linkedin", name: null, state }],
    status: "on",
  };
}

function onLinkedin(message: Said): LeadConversationMessageDto {
  return conversationMessageFixture({
    channel: "direct",
    sendTo: PROFILE,
    subject: null,
    text: "Hi Odalys",
    ...message,
  });
}

function request(message: Said = {}): LeadConversationMessageDto {
  return onLinkedin({
    id: "request",
    kind: "request",
    pressId: REQUEST_ID,
    text: "",
    ...message,
  });
}

function first(message: Said = {}): LeadConversationMessageDto {
  return onLinkedin({ id: "first", pressId: MESSAGE_ID, ...message });
}

function theirs(message: Said = {}): LeadConversationMessageDto {
  return onLinkedin({
    canCheck: false,
    direction: "incoming",
    id: "theirs",
    kind: "answer",
    sentFrom: PROFILE,
    state: "received",
    text: "Sure",
    ...message,
  });
}

function knownAs(
  relation: Relation,
  messages: LeadConversationMessageDto[] = [],
  isAccepted = false,
): LeadConversationDto {
  const isTheirs = messages.some(({ direction }) => direction === "incoming");

  return conversationFixture(
    messages,
    isTheirs ? [{ by: "caller", channel: "direct", sendTo: PROFILE }] : [],
    { address: PROFILE, isAccepted, relation },
  );
}

function viewOf(
  conversation: LeadConversationDto | undefined,
  facts: Partial<LeadSendingFacts> = {},
  message: Partial<LeadMessageDto> = {},
  status: LeadStatus = "ready",
) {
  return leadSendingView(
    {
      conversation,
      isReadingConnection: false,
      isUnreadable: false,
      presses: NO_PRESSES,
      sending: sendingWith("connected"),
      ...facts,
    },
    { ...MESSAGE, ...message },
    status,
  );
}

describe("the direct message of a lead on LinkedIn", () => {
  it("waits while LinkedIn is asked how they know each other", () => {
    const waiting = { ...COPY_ONLY, action: { channel: "direct", type: "waiting" } };

    expect(viewOf(conversationFixture([]), { isReadingConnection: true })).toEqual(waiting);
    expect(viewOf(undefined)).toEqual(waiting);
  });

  it("is sent to someone the member is connected to", () => {
    expect(viewOf(knownAs("connected"))).toEqual({ ...COPY_ONLY, action: SEND });
  });

  it("can be tried when LinkedIn couldn't be asked, or was asked about someone else", () => {
    expect(viewOf(conversationFixture([]))).toEqual({ ...COPY_ONLY, action: SEND });
    expect(viewOf(knownAs(null))).toEqual({ ...COPY_ONLY, action: SEND });
    expect(viewOf(knownAs("stranger"), {}, { sendTo: OTHER_PROFILE })).toMatchObject({
      action: { channel: "direct", seen: { address: OTHER_PROFILE }, type: "send" },
      line: null,
    });
  });

  it("needs a connection request first for a stranger", () => {
    expect(viewOf(knownAs("stranger"))).toEqual({
      ...COPY_ONLY,
      action: REQUEST,
      line: STRANGER,
    });
  });

  it("names the last request, also one to an older profile", () => {
    const older = request({ sendTo: OTHER_PROFILE });

    expect(viewOf(knownAs("stranger", [older]))).toEqual({
      ...COPY_ONLY,
      action: { ...REQUEST, seen: { address: PROFILE, after: REQUEST_ID } },
      line: STRANGER,
    });
  });

  it("asks to accept their own request", () => {
    expect(viewOf(knownAs("asked"))).toEqual({
      ...OPENED,
      connection: "asked",
      line: "They asked to connect. Accept it on LinkedIn first.",
    });
  });

  it.each<[string, Partial<LeadSendingFacts>, Partial<LeadMessageDto>, LeadStatus]>([
    ["on X", {}, { sendTo: "https://x.com/odalys" }, "ready"],
    ["at a company's page", {}, { sendTo: "https://linkedin.com/company/acme" }, "ready"],
    ["without a profile", {}, { sendTo: null }, "ready"],
    ["once it was sent by hand", {}, { sent: true }, "contacted"],
    ["for a rejected lead", {}, {}, "rejected"],
    ["without the feature", { sending: { status: "off" } }, {}, "ready"],
    ["while LinkedIn is being connected", { sending: sendingWith("connecting") }, {}, "ready"],
  ])("has the buttons of today %s", (_where, facts, message, status) => {
    const { sendTo = PROFILE } = message;

    expect(viewOf(knownAs("stranger"), facts, message, status)).toEqual({
      ...TODAY,
      openAt: sendTo,
    });
  });

  it("has the buttons of today for a profile nobody can reach", () => {
    expect(viewOf(knownAs("unreachable"))).toEqual(TODAY);
  });

  it("offers to connect LinkedIn, or to log in again", () => {
    expect(viewOf(knownAs(null), { sending: sendingWith("not_connected") })).toEqual({
      ...TODAY,
      offersConnect: true,
    });
    expect(viewOf(knownAs("stranger"), { sending: sendingWith("signed_out") })).toEqual({
      ...COPY_ONLY,
      action: { channel: "direct", type: "reconnect" },
      line: "Your LinkedIn is signed out.",
    });
  });
});

describe("a connection request", () => {
  const sending = { ...COPY_ONLY, action: { channel: "direct", type: "sending" } };

  it("is being sent", () => {
    const presses = { ...NO_PRESSES, request: { ...IDLE, isSending: true } };

    expect(viewOf(knownAs("stranger"), { presses })).toEqual(sending);
    expect(viewOf(knownAs(null), { presses })).toEqual(sending);
    expect(viewOf(knownAs("stranger", [request({ state: "sending" })]))).toEqual(sending);
  });

  it("is sent, from Huglead or by hand, and leaves nothing to press", () => {
    const sent = { ...OPENED, connection: "requested" };

    expect(viewOf(knownAs("requested", [request()]))).toEqual(sent);
    expect(viewOf(knownAs("requested"))).toEqual(sent);
    expect(viewOf(knownAs("stranger", [request()]))).toEqual(sent);
    expect(viewOf(conversationFixture([request()]))).toEqual(sent);
  });

  it("isn't offered again while nobody knows whether it was sent", () => {
    expect(viewOf(knownAs("stranger", [request({ state: "unconfirmed" })]))).toEqual({
      ...OPENED,
      line: "Checking whether it was sent…",
    });
    expect(viewOf(knownAs("stranger", [request({ state: "unchecked" })]))).toEqual({
      ...OPENED,
      action: { channel: "direct", type: "check" },
      line: "We couldn't check your requests on LinkedIn.",
    });
  });

  it("waits while one to an older profile is still being checked", () => {
    const older = (message: Said) => request({ sendTo: OTHER_PROFILE, ...message });
    const checking = {
      ...COPY_ONLY,
      line: "Checking whether it was sent…",
      openAt: OTHER_PROFILE,
    };

    for (const relation of ["stranger", null] as const) {
      expect(viewOf(knownAs(relation, [older({ state: "unconfirmed" })]))).toEqual(checking);
      expect(viewOf(knownAs(relation, [older({ state: "sending" })]))).toEqual(sending);
    }

    expect(viewOf(knownAs("stranger", [older({ state: "unchecked" })]))).toMatchObject({
      action: { ...REQUEST, seen: { address: PROFILE, after: REQUEST_ID } },
      line: STRANGER,
    });
  });

  it("gives way to the message when nobody knows any more whether they are connected", () => {
    const stopped = request({ state: "failed" });

    expect(viewOf(knownAs("asked", [stopped]))).toMatchObject({ connection: "asked" });
    expect(viewOf(knownAs(null, [stopped]))).toEqual({ ...COPY_ONLY, action: SEND });
  });

  it("can be sent again once it wasn't found", () => {
    const notFound = knownAs("stranger", [request({ state: "not_found" })]);
    const notice = "The profile changed. Check it and send again.";

    expect(viewOf(notFound)).toEqual({
      ...OPENED,
      action: {
        channel: "request",
        seen: { address: PROFILE, after: REQUEST_ID },
        type: "send_again",
      },
      line: REQUEST_NOT_FOUND,
    });
    expect(
      viewOf(notFound, { presses: { ...NO_PRESSES, request: { ...IDLE, notice } } }).line,
    ).toBe(notice);
    expect(
      viewOf(notFound, { presses: { ...NO_PRESSES, request: { ...IDLE, notice: "Later" } } }).line,
    ).toBe(REQUEST_NOT_FOUND);
  });

  it.each([
    [
      "request_limit",
      "LinkedIn's limit for connection requests is reached. Try again in a few days.",
    ],
    ["asked_recently", "LinkedIn doesn't allow another request to this person for 3 weeks."],
    ["refused", "LinkedIn refused this request."],
    ["limit_reached", "You've sent 10 connection requests in the last 24 hours. Try again later."],
    ["unavailable", "Sending isn't available right now."],
  ] as const)("says why it wasn't sent when it is %s", (failure, line) => {
    const failed = request({ failure, state: "failed" });
    const view = {
      ...COPY_ONLY,
      action: { ...REQUEST, seen: { address: PROFILE, after: REQUEST_ID } },
      line,
    };

    expect(viewOf(knownAs("stranger", [failed]))).toEqual(view);
    expect(viewOf(knownAs(null, [failed]))).toEqual(view);
    expect(viewOf(knownAs("stranger", [{ ...failed, sendTo: OTHER_PROFILE }])).line).toBe(STRANGER);
  });

  it("is unconfirmed after its request was cut off", () => {
    const before = knownAs("stranger", [request({ state: "failed" })]);
    const seen = { address: PROFILE, after: REQUEST_ID };
    const unsure = {
      ...request({ canCheck: false, state: "unconfirmed" }),
      id: expect.any(String),
      occurredAt: expect.any(String),
    };

    expect(withUnconfirmedRequest(before, seen)).toEqual({ ...before, messages: [unsure] });
    expect(withUnconfirmedRequest(undefined, { ...seen, after: null })).toEqual({
      answering: [],
      connection: null,
      messages: [{ ...unsure, pressId: expect.any(String) }],
    });
  });

  it("never lies beside a way to send a second one while it may be out", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("sending", "unconfirmed", "sent", "unchecked"),
        fc.constantFrom<Relation>("stranger", "requested", "asked", "unreachable", null),
        fc.constantFrom(...SendingAccountStateSchema.options),
        fc.boolean(),
        (state, relation, account, isSending) => {
          const { action } = viewOf(knownAs(relation, [request({ state })]), {
            presses: { ...NO_PRESSES, request: { ...IDLE, isSending } },
            sending: sendingWith(account),
          });

          expect(["check", "reconnect", "sending", undefined]).toContain(action?.type);
        },
      ),
    );
  });
});

describe("the direct message after a press", () => {
  it("goes to someone who accepted, and says that they did", () => {
    const accepted = knownAs("connected", [request()], true);
    const failed = knownAs(
      "connected",
      [request(), first({ failure: "refused", state: "failed" })],
      true,
    );

    expect(viewOf(accepted)).toEqual({ ...COPY_ONLY, action: SEND, connection: "accepted" });
    expect(viewOf(failed)).toEqual({
      ...TODAY,
      action: { ...SEND, seen: { ...SEND.seen, after: MESSAGE_ID } },
      connection: "accepted",
      line: "LinkedIn refused this message.",
    });
  });

  it("is sent, with a way to the profile", () => {
    expect(viewOf(knownAs("connected", [first()]), {}, { sent: true }, "contacted")).toEqual({
      ...OPENED,
      isSent: true,
    });
  });

  it("can be looked for again, or sent again once it isn't in the chat", () => {
    expect(viewOf(knownAs("connected", [first({ state: "unchecked" })]))).toEqual({
      ...TODAY,
      action: { channel: "direct", type: "check" },
      line: "We couldn't check your LinkedIn messages.",
    });
    expect(viewOf(knownAs("connected", [first({ state: "not_found" })]))).toEqual({
      ...TODAY,
      action: { ...SEND, seen: { ...SEND.seen, after: MESSAGE_ID }, type: "send_again" },
      line: "We couldn't find it in your LinkedIn chat. Check there before you send it again.",
    });
  });

  it("shows how they know each other when they turned out not to be connected", () => {
    expect(viewOf(knownAs("stranger", [first({ state: "failed" })]))).toEqual({
      ...COPY_ONLY,
      action: REQUEST,
      line: STRANGER,
    });
  });

  it("isn't suggested any more once they wrote first", () => {
    expect(viewOf(knownAs("connected", [request(), theirs()], true), {}, {}, "replied")).toEqual(
      OPENED,
    );
  });

  it("is unconfirmed after its request was cut off, beside the connection request", () => {
    const before = knownAs("connected", [request()], true);
    const seen = { address: PROFILE, after: null, text: "Hi Odalys" };

    expect(withUnconfirmedFirst(before, { channel: "direct", seen })).toMatchObject({
      connection: before.connection,
      messages: [
        { channel: "direct", kind: "first", state: "unconfirmed", subject: null },
        { kind: "request" },
      ],
    });
  });
});

describe("readsConnection", () => {
  const reads = (
    conversation: LeadConversationDto | undefined,
    message: Partial<LeadMessageDto> = {},
    { sending = sendingWith("connected"), status = "ready" as LeadStatus } = {},
  ) => readsConnection({ conversation, sending }, { ...MESSAGE, ...message }, status);

  it("asks LinkedIn only about a message that can still be sent", () => {
    expect(reads(conversationFixture([]))).toBe(true);
    expect(reads(knownAs("requested", [request(), first({ state: "failed" })]))).toBe(true);

    expect(reads(undefined)).toBe(false);
    expect(reads(knownAs("connected", [first()]))).toBe(false);
    expect(reads(knownAs("connected", [theirs()]))).toBe(false);
    expect(reads(conversationFixture([]), { sent: true })).toBe(false);
    expect(reads(conversationFixture([]), { channel: "email" })).toBe(false);
    expect(reads(conversationFixture([]), { sendTo: null })).toBe(false);
    expect(reads(conversationFixture([]), { sendTo: "https://x.com/odalys" })).toBe(false);
    expect(reads(conversationFixture([]), {}, { status: "won" })).toBe(false);
    expect(reads(conversationFixture([]), {}, { sending: sendingWith("signed_out") })).toBe(false);
    expect(reads(conversationFixture([]), {}, { sending: { status: "off" } })).toBe(false);
  });
});

describe("following what happens on LinkedIn", () => {
  it("keeps asking after a request or a message, and sees when they accept", () => {
    expect(conversationPollMs(knownAs("requested", [request()]))).toBe(time.THIRTY_SECONDS);
    expect(conversationPollMs(knownAs("connected", [first()]))).toBe(time.THIRTY_SECONDS);

    const waiting = knownAs("requested", [request()]);
    expect(hasMoved(waiting, knownAs("connected", [request()], true))).toBe(true);
    expect(hasMoved(waiting, knownAs("requested", [request()]))).toBe(false);
  });

  it("opens the direct message of someone who accepted, unless they answered elsewhere", () => {
    const accepted = knownAs("connected", [request()], true);
    const email = theirs({ channel: "email" });

    expect(preferredChannel(accepted)).toBe("direct");
    expect(preferredChannel(knownAs("requested", [request()]))).toBeNull();
    expect(preferredChannel({ ...accepted, messages: [request(), email] })).toBe("email");
  });

  it("offers to take back only what was sent by hand", () => {
    const sending = sendingWith("connected");

    expect(offersUndo({ conversation: knownAs("connected", [first()]), sending }, MESSAGE)).toBe(
      false,
    );
    expect(offersUndo({ conversation: knownAs("requested", [request()]), sending }, MESSAGE)).toBe(
      true,
    );
    expect(offersUndo({ conversation: undefined, sending }, MESSAGE)).toBe(false);
    expect(offersUndo({ conversation: undefined, sending }, { ...MESSAGE, sendTo: null })).toBe(
      true,
    );
  });
});

describe("the conversation on LinkedIn", () => {
  const said = (
    messages: LeadConversationMessageDto[],
    state: SendingAccountState = "connected",
    answering = knownAs("connected", messages, true).answering,
  ) =>
    conversationView(
      {
        ...IDLE,
        conversation: { ...knownAs("connected", messages, true), answering },
        draft: null,
        sending: sendingWith(state),
      },
      "direct",
      "Odalys Renner",
    );

  it("shows their messages without the request, by their first name", () => {
    const view = said([request(), theirs({ sentFrom: OTHER_PROFILE })]);

    expect(view?.entries).toMatchObject([{ note: null, text: "Sure", title: "Odalys replied" }]);
    expect(view?.box).toMatchObject({ channel: "direct", recipient: null, text: "" });
  });

  it.each([
    [1, "", "Odalys sent a file. Open LinkedIn to see it."],
    [3, "See these", "Odalys sent 3 files. Open LinkedIn to see them."],
  ])("points to LinkedIn for %i files", (attachmentCount, text, note) => {
    expect(said([first(), theirs({ attachmentCount, text })])?.entries[0]?.note).toBe(note);
  });

  it("speaks of LinkedIn in the box, not of a mailbox", () => {
    const ours = (state: LeadConversationMessageDto["state"], message: Said = {}) =>
      onLinkedin({ id: "ours", kind: "answer", state, text: "Great", ...message });

    expect(said([first(), theirs(), ours("unchecked")])?.box).toMatchObject({
      action: { type: "check" },
      line: "We couldn't check your LinkedIn messages.",
    });
    expect(said([first(), theirs(), ours("failed", { failure: "refused" })])?.box).toMatchObject({
      line: "LinkedIn refused this message.",
      text: "Great",
    });
    expect(said([first(), theirs()], "signed_out")?.box).toMatchObject({
      action: { type: "reconnect" },
      line: "Your LinkedIn is signed out.",
    });
    expect(
      said([first(), theirs()], "connected", [{ by: "nobody", channel: "direct" }])?.note,
    ).toBe(
      "This conversation started from an account that isn't connected any more. Answer it on LinkedIn.",
    );
  });
});
