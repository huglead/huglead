import type { AnswerableMessage } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EngineMessageSchema } from "../../../../src/engine/messages.js";
import { NewEmailPayloadSchema, receivedJobOf } from "../../../../src/engine/sending/new-email.js";

const MAX_QUEUE_BYTES = 128_000;
const LEAD = "tobin@example.com";
const OLIVE = "olive@orbit.example";
const NOOR = "noor@example.com";
const OURS: AnswerableMessage = {
  accountId: "a_1",
  accountName: "ada@example.com",
  accountUserId: null,
  id: "m_1",
  isHandedOver: false,
  kind: "first",
  leadId: "l_1",
  messageId: "<1@mail.example>",
  occurredAt: new Date("2026-12-28T12:00:00.000Z"),
  organizationId: "o_1",
  sendTo: LEAD,
  sentFrom: null,
  subject: "Hello",
  takenOverBy: null,
  threadId: "thread_1",
};
const WITHOUT_IDS: AnswerableMessage = { ...OURS, messageId: null, threadId: null };
const ANSWER = {
  date: "2026-12-28T13:00:00.000Z",
  from: [{ email: LEAD }],
  subject: "Re: Hello",
  thread_id: "thread_1",
  to: [{ email: "ada@example.com" }],
};

function jobOf(
  email: object,
  ours: readonly AnswerableMessage[] = [OURS],
  accountName: string | null = "ada@example.com",
) {
  const payload = NewEmailPayloadSchema.parse({ email, folder_id: "folder_inbox" });
  return receivedJobOf({ ...payload, accountName }, ours);
}

function inReplyTo(value: string) {
  return {
    headers: [
      { name: "In-Reply-To", value },
      { name: "References", value: `<1@mail.example> ${value}` },
    ],
  };
}

function reference(value: string) {
  return { headers: [{ name: "References", value }], thread_id: null };
}

describe("receivedJobOf", () => {
  it("keeps only what the conversation shows or needs", () => {
    const job = jobOf({
      ...ANSWER,
      attachments: [{ name: "a.pdf" }, "broken"],
      body: "<b>Sure</b>",
      body_plain: " Sure\r\n",
      cc: [{ email: "cc@example.com" }],
      folders: ["folder_inbox", "label_1", null],
      headers: [{ name: "X-Secret", value: "secret" }, "broken"],
      id: "email_1",
      message_id: "<2@mail.example>",
      snippet: "Sure",
    });

    expect(job).toEqual({
      type: "message.received",
      answered: { accountId: "a_1", leadId: "l_1", organizationId: "o_1", sendTo: LEAD },
      folderIds: ["folder_inbox", "label_1"],
      leadMessageId: "m_1",
      message: {
        attachmentCount: 2,
        date: ANSWER.date,
        isAutomatic: false,
        messageId: "<2@mail.example>",
        sendTo: LEAD,
        sentFrom: LEAD,
        subject: "Re: Hello",
        text: "Sure",
        threadId: "thread_1",
        unipileMessageId: "email_1",
      },
    });
    expect(EngineMessageSchema.parse(job)).toEqual(job);
  });

  it("takes a mail that says little else than its thread", () => {
    const { from, thread_id } = ANSWER;

    expect(jobOf({ from, thread_id, to: [{ email: "ada@example.com" }] })).toMatchObject({
      folderIds: ["folder_inbox"],
      message: {
        attachmentCount: 0,
        date: null,
        isAutomatic: false,
        messageId: null,
        subject: "",
        text: "",
        unipileMessageId: null,
      },
    });
    const withoutFolder = NewEmailPayloadSchema.parse({ email: ANSWER });
    expect(receivedJobOf({ ...withoutFolder, accountName: null }, [OURS])).toMatchObject({
      folderIds: [],
    });
    expect(jobOf({ from }, [{ ...WITHOUT_IDS, subject: null }])).toBeNull();
    expect(jobOf({ ...ANSWER, subject: "" }, [{ ...WITHOUT_IDS, subject: null }])).toMatchObject({
      message: { threadId: "thread_1" },
    });
  });

  it("goes to the lead whose email it names when a thread holds two", () => {
    const other = { ...OURS, id: "m_2", leadId: "l_2", messageId: "<2@mail.example>" };
    const named = { headers: [{ name: "In-Reply-To", value: "<2@mail.example>" }] };

    expect(jobOf({ ...ANSWER, ...named }, [OURS, other])).toMatchObject({ leadMessageId: "m_2" });
    expect(jobOf(ANSWER, [OURS, other])).toBeNull();
    expect(jobOf(ANSWER, [OURS, { ...other, leadId: "l_1" }])).toMatchObject({
      leadMessageId: "m_1",
    });
  });

  it("answers the email of a sequence that it names, else the last one before it", () => {
    const step = { ...OURS, kind: "step" as const };
    const later = {
      ...step,
      id: "m_3",
      messageId: "<3@mail.example>",
      occurredAt: new Date("2026-12-28T14:00:00.000Z"),
    };
    const last = {
      ...step,
      id: "m_2",
      messageId: "<2@mail.example>",
      occurredAt: new Date("2026-12-28T12:30:00.000Z"),
    };
    const ours = [later, last, step];
    const named = { headers: [{ name: "In-Reply-To", value: "<1@mail.example>" }] };

    expect(jobOf({ ...ANSWER, ...named }, ours)).toMatchObject({ leadMessageId: "m_1" });
    expect(jobOf(ANSWER, ours)).toMatchObject({ leadMessageId: "m_2" });
    expect(jobOf({ ...ANSWER, date: undefined }, ours)).toMatchObject({ leadMessageId: "m_3" });
    expect(jobOf({ ...ANSWER, date: "2026-12-28T11:00:00.000Z" }, ours)).toMatchObject({
      leadMessageId: "m_3",
    });
  });

  it("belongs to an email with ids only by them", () => {
    const sameSubject = { ...ANSWER, thread_id: null };

    expect(jobOf(sameSubject)).toBeNull();
    expect(jobOf(sameSubject, [WITHOUT_IDS])).not.toBeNull();
    expect(jobOf(sameSubject, [{ ...WITHOUT_IDS, threadId: "thread_1" }])).toBeNull();
    expect(jobOf({ ...sameSubject, date: "yesterday" }, [WITHOUT_IDS])).toBeNull();
    expect(jobOf({ ...sameSubject, subject: "Fwd: Hello" }, [WITHOUT_IDS])).toBeNull();
  });

  it.each([
    ["<1@mail.example>", true],
    ["<0@mail.example>\r\n\t<1@mail.example>", true],
    ["1@mail.example", true],
    ["<11@mail.example>", false],
    ["<1@mail.example.evil>", false],
    ["<>", false],
  ])("compares whole Message-IDs: %s", (value, isOurs) => {
    expect(jobOf({ ...ANSWER, ...reference(value) }) !== null).toBe(isOurs);
  });

  it.each<[string, AnswerableMessage, string | null]>([
    ["the account's name", OURS, null],
    ["the name in the event", { ...OURS, accountName: null }, "Ada@Example.com"],
    [
      "the provider's user id",
      { ...OURS, accountName: "Ada", accountUserId: "ada@example.com" },
      "Ada",
    ],
    ["the sender of our email", { ...OURS, accountName: null, sentFrom: "ada@example.com" }, null],
  ])("knows the mailbox's own mail by %s", (_name, ours, accountName) => {
    const own = { ...ANSWER, from: [{ email: "ada@example.com" }], to: [{ email: LEAD }] };

    expect(jobOf(own, [ours], accountName)).toBeNull();
    expect(jobOf(ANSWER, [ours], accountName)).not.toBeNull();
  });

  it.each<[string, object, boolean]>([
    ["someone at another domain, answering our email", inReplyTo("<1@mail.example>"), false],
    [
      "someone at another domain, answering our email and the lead",
      { ...inReplyTo("<1@mail.example>"), cc: [{ email: LEAD }] },
      true,
    ],
    [
      "someone whose mail also went to an address that can't be read",
      {
        ...inReplyTo("<1@mail.example>"),
        cc: [{ email: "Team" }, { email: LEAD }],
        to: [{ email: "Team" }, { email: "ada@example.com" }],
      },
      true,
    ],
    ["a colleague, answering what the member forwarded", inReplyTo("<forward@x.example>"), false],
    ["a person in Cc, answering only the member", inReplyTo("<lead@x.example>"), false],
    [
      "a person in Cc, answering everyone",
      { ...inReplyTo("<lead@x.example>"), cc: [{ email: LEAD }] },
      true,
    ],
    ["someone who names no mail", {}, false],
    [
      "someone whose mail didn't go to the mailbox",
      { ...inReplyTo("<1@mail.example>"), to: [{ email: LEAD }] },
      false,
    ],
  ])("reads mail in our thread from %s: %s", (_name, change, isKept) => {
    const job = jobOf({ ...ANSWER, from: [{ email: OLIVE }], ...change });

    expect(job?.message.sentFrom).toBe(isKept ? OLIVE : undefined);
  });

  it("always takes the lead's own mail in our thread, also an answer to someone else", () => {
    const answered = { ...OURS, id: "m_2", kind: "answer" as const, sendTo: OLIVE };

    expect(jobOf({ ...ANSWER, ...inReplyTo("<olive@x.example>") }, [answered, OURS])).toMatchObject(
      { leadMessageId: "m_2", message: { sentFrom: LEAD } },
    );
  });

  it("takes an answer to our answer, but nothing else, from someone we answered", () => {
    const ours = [
      { ...OURS, id: "m_2", kind: "answer" as const, messageId: "<2@mail.example>", sendTo: OLIVE },
      OURS,
    ];
    const olive = { ...ANSWER, from: [{ email: OLIVE }] };

    expect(jobOf({ ...olive, ...inReplyTo("<2@mail.example>") }, ours)).not.toBeNull();
    expect(jobOf({ ...olive, ...inReplyTo("<other@x.example>") }, ours)).toBeNull();
  });

  it.each([
    { from: "kim@comet.example", isKept: true, lead: "tobin@comet.example" },
    { from: "kim@comet.example", isKept: false, lead: "tobin@orbit.example" },
    { from: "kim@gmail.com", isKept: false, lead: "tobin@gmail.com" },
    {
      from: "kim@comet.example",
      isKept: false,
      lead: "tobin@comet.example",
      more: " <2@x.example>",
    },
  ])(
    "takes an answer to $lead from $from only at their company, and to nothing more: $more",
    ({ from, isKept, lead, more = "" }) => {
      const headers = inReplyTo(`<1@mail.example>${more}`);
      const answer = { ...ANSWER, ...headers, from: [{ email: from }] };

      expect(jobOf(answer, [{ ...OURS, sendTo: lead }]) !== null).toBe(isKept);
    },
  );

  it("never takes mail from the member's own company, or when that isn't known", () => {
    const noor = { ...ANSWER, ...inReplyTo("<1@mail.example>"), from: [{ email: NOOR }] };
    const unknown = [{ ...OURS, accountName: null }];

    expect(jobOf(noor)).toBeNull();
    expect(jobOf({ ...noor, cc: [{ email: LEAD }] })).toBeNull();
    const olive = { ...noor, cc: [{ email: LEAD }], from: [{ email: OLIVE }] };
    expect(jobOf(olive)).not.toBeNull();
    expect(jobOf(olive, unknown, "Ada")).toBeNull();
    expect(jobOf(ANSWER, unknown, "Ada")).not.toBeNull();
  });

  it("fits the queue whatever the mail holds", () => {
    const long = "\u{1F680}漢".repeat(200_000);
    const job = jobOf({
      ...ANSWER,
      attachments: Array.from({ length: 2000 }, () => ({})),
      body_plain: long,
      folders: Array.from({ length: 500 }, (_, index) => `${String(index)}${"f".repeat(200)}`),
      id: "i".repeat(1000),
      message_id: `<${"m".repeat(990)}>`,
      subject: long,
    });

    expect(job?.message.text.length).toBeGreaterThan(9990);
    expect(job?.message.text.length).toBeLessThanOrEqual(10_000);
    expect(job?.message.text.isWellFormed()).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(job))).toBeLessThan(MAX_QUEUE_BYTES);
  });

  it("cuts a subject at 1000 characters, before an emoji that doesn't fit", () => {
    const family = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}";
    const subjectOf = (subject: string) => jobOf({ ...ANSWER, subject })?.message.subject;

    expect(subjectOf("a".repeat(3000))).toBe("a".repeat(1000));
    expect(subjectOf(`${"a".repeat(995)}${family}`)).toBe("a".repeat(995));
  });

  it("never takes mail that names none of our emails, whatever shape it has", () => {
    const shapes = fc.oneof(fc.anything(), fc.string(), fc.constant(undefined));
    const mail = fc.record({
      attachments: shapes,
      body_plain: shapes,
      cc: shapes,
      date: fc.oneof(shapes, fc.constant(ANSWER.date)),
      folders: shapes,
      from: fc.oneof(
        shapes,
        fc.constant([{ email: LEAD }]),
        fc.constant([{ email: "x@y.example" }]),
      ),
      headers: fc.oneof(
        shapes,
        fc.array(
          fc.record({
            name: fc.constantFrom("In-Reply-To", "References", "Auto-Submitted"),
            value: fc.string(),
          }),
        ),
      ),
      id: shapes,
      message_id: fc.oneof(shapes, fc.constant(OURS.messageId)),
      reply_to: shapes,
      subject: fc.oneof(shapes, fc.constant("Re: Hello")),
      thread_id: fc.oneof(shapes, fc.constant("thread_2")),
      to: shapes,
    });

    fc.assert(
      fc.property(mail, (email) => {
        expect(jobOf(email)).toBeNull();
      }),
    );
  });
});
