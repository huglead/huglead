import type {
  LeadAnsweringDto,
  LeadConversationMessageDto,
  SendingAccountState,
  SendingDto,
} from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type AnswerDraft,
  type ConversationFacts,
  conversationView,
  draftOf,
  isAnswered,
  isBeingChecked,
  preferredChannel,
  withUnconfirmedAnswer,
} from "../../src/lib/lead-conversation";
import { conversationFixture, conversationMessageFixture } from "../support/conversation-fixture";

const LEAD = "robin@orbit.example";
const OTHER = "olive@orbit.example";
const CALLER: LeadAnsweringDto = { by: "caller", channel: "email", sendTo: LEAD };
const FIRST = conversationMessageFixture({ id: "first" });
const THEIRS = conversationMessageFixture({
  canCheck: false,
  direction: "incoming",
  id: "theirs",
  kind: "answer",
  occurredAt: "2026-12-28T13:00:00.000Z",
  sentFrom: LEAD,
  state: "received",
  text: "Tell me more",
});
const NOT_FOUND = "We couldn't find it in your sent mail. Check there before you send it again.";
const UNDER_WAY = ["sending", "unconfirmed", "unchecked"] as const;

function ours(message: Partial<LeadConversationMessageDto> = {}): LeadConversationMessageDto {
  return conversationMessageFixture({ id: "ours", kind: "answer", text: "Sure", ...message });
}

function sendingWith(state: SendingAccountState): SendingDto {
  return {
    accepted: [],
    accounts: [{ id: null, isSlow: false, kind: "email", name: null, state }],
    status: "on",
  };
}

function typed(text: string): AnswerDraft {
  return { sentBefore: 0, text };
}

function viewOf(
  messages: LeadConversationMessageDto[],
  facts: Partial<ConversationFacts> = {},
  answering = CALLER,
  leadName = "Robin Orbit",
) {
  return conversationView(
    {
      conversation: conversationFixture([FIRST, ...messages], [answering]),
      draft: null,
      isSending: false,
      notice: null,
      sending: sendingWith("connected"),
      ...facts,
    },
    "email",
    leadName,
  );
}

function boxOf(messages: LeadConversationMessageDto[], facts: Partial<ConversationFacts> = {}) {
  return viewOf([THEIRS, ...messages], facts)?.box;
}

describe("what was said", () => {
  it("shows what they wrote and what was answered, oldest first", () => {
    expect(viewOf([THEIRS, ours({ occurredAt: "2026-12-28T14:00:00.000Z" })])?.entries).toEqual([
      {
        id: "theirs",
        isFromLead: true,
        note: null,
        occurredAt: "2026-12-28T13:00:00.000Z",
        text: "Tell me more",
        title: "Robin replied",
      },
      {
        id: "ours",
        isFromLead: false,
        note: null,
        occurredAt: "2026-12-28T14:00:00.000Z",
        text: "Sure",
        title: "You replied",
      },
    ]);
  });

  it.each([
    ["Robin Orbit", "Robin replied"],
    ["Dr. Robin Orbit", "Dr. Robin Orbit replied"],
    ["Dr Robin Orbit", "Dr Robin Orbit replied"],
    ["Åsa-Lena Orbit", "Åsa-Lena replied"],
    ["@robin_orbit", "@robin_orbit replied"],
  ])("calls %s by their first name when it is one", (name, title) => {
    expect(viewOf([THEIRS], {}, CALLER, name)?.entries[0]?.title).toBe(title);
  });

  it.each<[string, Partial<LeadConversationMessageDto>, string]>([
    ["the lead's address in other letters", { sentFrom: "Robin@Orbit.example" }, "Robin replied"],
    ["someone else", { sentFrom: OTHER }, `${OTHER} replied`],
    ["nobody known", { sentFrom: null }, "Robin replied"],
    ["a machine", { isAutomatic: true }, "Automatic reply"],
  ])("says who wrote: %s", (_name, message, title) => {
    expect(viewOf([{ ...THEIRS, ...message }])?.entries[0]?.title).toBe(title);
  });

  it("knows the lead's address from a sequence's email too", () => {
    const messages = [{ ...FIRST, kind: "step" as const }, THEIRS];
    const view = viewOf([], { conversation: conversationFixture(messages, [CALLER]) });

    expect(view?.entries).toMatchObject([
      { id: "first", isFromLead: false, text: "Hi Robin", title: "Email sent" },
      { id: "theirs", title: "Robin replied" },
    ]);
    expect(view?.box).toMatchObject({ recipient: null });
  });

  it("shows what a sequence sent once it went out, before they answer too", () => {
    const sent = conversationMessageFixture({ channel: "direct", id: "sent", kind: "step" });
    const under = UNDER_WAY.map((state) => ({ ...sent, id: state, state }));
    const view = conversationView(
      {
        conversation: conversationFixture([sent, ...under]),
        draft: null,
        isSending: false,
        notice: null,
        sending: sendingWith("connected"),
      },
      "direct",
      "Robin Orbit",
    );

    expect(view?.entries.map(({ id, title }) => [id, title])).toEqual([["sent", "Message sent"]]);
  });

  it.each<[LeadAnsweringDto, string]>([
    [{ by: "teammate", channel: "email", name: "Noor Example" }, "Noor Example replied"],
    [{ by: "nobody", channel: "email" }, "Reply sent"],
  ])("says who answered: %j", (answering, title) => {
    expect(viewOf([THEIRS, ours()], {}, answering)?.entries[1]?.title).toBe(title);
  });

  it.each([
    [0, "Hi", null],
    [1, "Hi", "1 attachment. Open your mailbox to see it."],
    [2, "", "2 attachments. Open your mailbox to see them."],
    [0, "", "This email has no text. Open your mailbox to see it."],
  ])("points to the mailbox for %i attachments and the text %j", (attachmentCount, text, note) => {
    expect(viewOf([{ ...THEIRS, attachmentCount, text }])?.entries[0]?.note).toBe(note);
  });

  it("sends nobody to a mailbox that isn't theirs", () => {
    const teammate: LeadAnsweringDto = { by: "teammate", channel: "email", name: "Noor Example" };

    expect(viewOf([{ ...THEIRS, attachmentCount: 2 }], {}, teammate)?.entries[0]?.note).toBe(
      "2 attachments.",
    );
  });

  it.each([
    ["wrong_address", "This address doesn't work."],
    ["came_back", "This email came back."],
    [null, "This email came back."],
  ] as const)("says when an answer bounced: %s", (failure, note) => {
    const { box, entries } = viewOf([THEIRS, ours({ failure, state: "bounced" })]) ?? {};

    expect(entries?.[1]).toMatchObject({ note, title: "You replied" });
    expect(box).toMatchObject({ text: "" });
  });

  it("is nothing before they wrote, on another channel or without the feature", () => {
    expect(viewOf([])).toBeNull();
    expect(viewOf([{ ...THEIRS, channel: "direct" }])).toBeNull();
    expect(viewOf([THEIRS], { conversation: undefined })).toBeNull();
    expect(viewOf([THEIRS], { sending: undefined })).toBeNull();
    expect(viewOf([THEIRS], { sending: { status: "off" } })).toBeNull();
  });

  it("knows on which channel something is being looked up", () => {
    const conversation = conversationFixture([
      { ...FIRST, state: "unconfirmed" },
      { ...FIRST, channel: "direct" },
    ]);

    expect(isBeingChecked(conversation, "email")).toBe(true);
    expect(isBeingChecked(conversation, "direct")).toBe(false);
    expect(isBeingChecked(undefined, "email")).toBe(false);
  });

  it("knows on which channel they answered", () => {
    const conversation = conversationFixture([FIRST, THEIRS]);

    expect(isAnswered(conversation, "email")).toBe(true);
    expect(isAnswered(conversation, "direct")).toBe(false);
    expect(isAnswered(conversationFixture([FIRST]), "email")).toBe(false);
    expect(isAnswered(undefined, "email")).toBe(false);

    const both = conversationFixture([THEIRS, { ...THEIRS, channel: "direct" }, FIRST]);
    expect(preferredChannel(both)).toBe("direct");
    expect(preferredChannel(conversationFixture([FIRST]))).toBeNull();
    expect(preferredChannel(undefined)).toBeNull();
  });
});

describe("who can answer", () => {
  it.each<[LeadAnsweringDto, string]>([
    [
      { by: "teammate", channel: "email", name: "Noor Example" },
      "Noor Example is talking to this lead.",
    ],
    [
      { by: "nobody", channel: "email" },
      "This conversation started from an account that isn't connected any more. Answer it in your mailbox.",
    ],
  ])("is told instead of a box: %j", (answering, note) => {
    expect(viewOf([THEIRS], {}, answering)).toMatchObject({ box: null, note });
  });

  it("is nobody after a machine's answer alone", () => {
    const conversation = conversationFixture([FIRST, { ...THEIRS, isAutomatic: true }]);

    expect(viewOf([], { conversation })).toMatchObject({ box: null, note: null });
  });

  it("names who gets it when that isn't the lead", () => {
    const answering: LeadAnsweringDto = { ...CALLER, sendTo: OTHER };

    expect(viewOf([THEIRS], {}, answering)?.box).toMatchObject({ recipient: OTHER });
    expect(viewOf([THEIRS], {}, { ...CALLER, sendTo: "ROBIN@orbit.example" })?.box).toMatchObject({
      recipient: null,
    });
  });
});

describe("the box to answer in", () => {
  it("waits for words, then sends them after the last message shown", () => {
    const empty = {
      action: { type: "waiting" },
      channel: "email",
      isLocked: false,
      line: null,
      recipient: null,
      text: "",
    };

    expect(boxOf([])).toEqual(empty);
    expect(boxOf([], { draft: typed(" \n") })).toEqual({ ...empty, text: " \n" });
    expect(boxOf([], { draft: typed(" Sure\n") })).toEqual({
      ...empty,
      action: { answer: { lastMessageId: "theirs", sentBefore: 0, text: "Sure" }, type: "send" },
      text: " Sure\n",
    });
  });

  it("shows what is being sent", () => {
    const sending = { action: { type: "sending" }, isLocked: true, line: null, text: "Sure" };

    expect(boxOf([], { draft: typed("Sure"), isSending: true })).toMatchObject(sending);
    expect(boxOf([ours({ state: "sending" })])).toMatchObject(sending);
    expect(boxOf([ours({ state: "sending" })], { draft: typed("More") })).toMatchObject(sending);
  });

  it("is empty once it was sent, and takes the same words again", () => {
    const draft = typed("Sure\n");
    const sent = boxOf([ours()], { draft });
    expect(sent).toMatchObject({ action: { type: "waiting" }, text: "" });

    const again = draftOf("Sure", conversationFixture([FIRST, THEIRS, ours()]), "email");
    expect(boxOf([ours()], { draft: again })).toMatchObject({
      action: { answer: { lastMessageId: "ours", sentBefore: 1, text: "Sure" }, type: "send" },
      text: "Sure",
    });
  });

  it("tells how often the caller saw these words go out, on this channel and by itself", () => {
    const shown = [
      ours({ id: "first_time" }),
      ours({ failure: "came_back", id: "came_back", state: "bounced" }),
      ours({ id: "other_words", text: "Sure!" }),
      ours({ channel: "direct", id: "elsewhere" }),
      { ...THEIRS, id: "their_words", text: "Sure" },
      ours({ failure: "refused", id: "refused", state: "failed" }),
    ];

    expect(boxOf(shown)).toMatchObject({
      action: { answer: { lastMessageId: "refused", sentBefore: 2, text: "Sure" } },
    });
  });

  it("keeps what is typed when the same words went out on another channel", () => {
    const elsewhere = ours({ channel: "direct", id: "elsewhere" });
    const conversation = conversationFixture([FIRST, THEIRS, elsewhere]);

    expect(boxOf([elsewhere], { draft: typed("Sure") })).toMatchObject({ text: "Sure" });
    expect(
      boxOf([elsewhere, ours()], { draft: draftOf("Sure", conversation, "email") }),
    ).toMatchObject({ text: "" });
  });

  it("only looks for it while nobody knows whether it was sent", () => {
    expect(boxOf([ours({ state: "unconfirmed" })], { isSending: true })).toMatchObject({
      action: null,
      isLocked: true,
      line: "Checking whether it was sent…",
      text: "Sure",
    });
    expect(boxOf([ours({ state: "unchecked" })])).toMatchObject({
      action: { type: "check" },
      isLocked: true,
      line: "We couldn't check your sent mail.",
      text: "Sure",
    });
  });

  it("asks to look in the mailbox before sending again", () => {
    const attempt = ours({ state: "not_found" });

    expect(boxOf([attempt])).toEqual({
      action: {
        answer: { lastMessageId: "ours", sentBefore: 0, text: "Sure" },
        type: "send_again",
      },
      channel: "email",
      isLocked: false,
      line: NOT_FOUND,
      recipient: null,
      text: "Sure",
    });
    expect(boxOf([attempt], { notice: "Sending isn't available right now." })).toMatchObject({
      line: NOT_FOUND,
    });
    expect(boxOf([{ ...attempt, failure: "refused" }])).toMatchObject({
      line: "Your mail provider refused this email.",
    });
  });

  it("keeps the words that weren't sent and says why, until they change", () => {
    const attempt = ours({ failure: "refused", state: "failed" });

    expect(boxOf([attempt])).toMatchObject({
      action: { answer: { lastMessageId: "ours", sentBefore: 0, text: "Sure" }, type: "send" },
      line: "Your mail provider refused this email.",
      text: "Sure",
    });
    expect(boxOf([attempt], { draft: typed("Sure!") })).toMatchObject({
      action: { type: "send" },
      line: null,
      text: "Sure!",
    });
    expect(boxOf([attempt], { draft: typed("") })).toMatchObject({ text: "" });
    expect(boxOf([], { draft: typed("Sure"), notice: "Not sent" })).toMatchObject({
      action: { type: "send" },
      line: "Not sent",
      text: "Sure",
    });
  });

  it("offers to log in again, with the words still there", () => {
    const sending = sendingWith("signed_out");

    expect(boxOf([ours({ state: "failed" })], { sending })).toMatchObject({
      action: { type: "reconnect" },
      isLocked: false,
      line: "Your mailbox is signed out.",
      text: "Sure",
    });
    expect(boxOf([ours({ state: "unchecked" })], { sending })).toMatchObject({
      action: { type: "reconnect" },
      isLocked: true,
    });
  });

  it.each<SendingAccountState>(["connecting", "not_connected", "unavailable", "unreachable"])(
    "says that it can't be sent while the mailbox is %s",
    (state) => {
      const facts = { draft: typed("Sure"), sending: sendingWith(state) };

      expect(boxOf([], facts)).toMatchObject({
        action: null,
        line: "Sending isn't available right now.",
        text: "Sure",
      });
    },
  );

  it("never offers to send beside an answer that is under way, or forgets its words", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...UNDER_WAY),
        fc.option(fc.string()),
        fc.boolean(),
        fc.option(fc.string()),
        (state, draft, isSending, notice) => {
          const facts = { draft: draft === null ? null : typed(draft), isSending, notice };
          const box = boxOf([ours({ state })], facts);

          expect(box).toMatchObject({ isLocked: true, text: "Sure" });
          expect(["check", "sending", undefined]).toContain(box?.action?.type);
        },
      ),
    );
  });

  it("keeps whatever is typed until a message with those words was sent", () => {
    const state = fc.constantFrom("failed", "not_found", "sent", "bounced");
    const messages = fc.array(fc.record({ state, text: fc.constantFrom("Sure", "No") }));

    fc.assert(
      fc.property(fc.string(), messages, messages, (text, before, after) => {
        const said = before.map((message) => ours({ ...message, state: "sent" }));
        const later = [...said, ...after.map(ours)];
        const draft = draftOf(text, conversationFixture([FIRST, THEIRS, ...said]), "email");
        const isSent = after.some(
          (message) => message.text === text.trim() && ["bounced", "sent"].includes(message.state),
        );

        if (!isSent) {
          expect(boxOf(later, { draft })).toMatchObject({ text });
        }
      }),
    );
  });
});

describe("an answer whose request was cut off", () => {
  const body = { lastMessageId: "theirs", sentBefore: 0, text: "Sure" };

  it("is unconfirmed until the api says what became of it", () => {
    const other = ours({ channel: "direct", id: "other", state: "failed" });
    const conversation = conversationFixture(
      [FIRST, THEIRS, ours({ id: "before", state: "failed" }), other],
      [CALLER],
    );

    const { answering, messages } = withUnconfirmedAnswer(conversation, body) ?? {};

    expect(answering).toEqual([CALLER]);
    expect(messages).toEqual([
      FIRST,
      THEIRS,
      other,
      {
        ...ours({ canCheck: false, state: "unconfirmed", subject: null }),
        id: expect.any(String),
        occurredAt: expect.any(String),
        pressId: expect.any(String),
      },
    ]);
  });

  it("changes nothing where nothing could be sent", () => {
    const theirs = conversationFixture(
      [FIRST, THEIRS],
      [{ by: "teammate", channel: "email", name: "Noor Example" }],
    );

    expect(withUnconfirmedAnswer(undefined, body)).toBeUndefined();
    expect(withUnconfirmedAnswer(theirs, body)).toBe(theirs);
    expect(withUnconfirmedAnswer(theirs, { ...body, lastMessageId: "unknown" })).toBe(theirs);
  });
});
