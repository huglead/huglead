import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerSubject,
  momentAfter,
  withoutQuotes,
} from "../../../../src/engine/sending/conversation.js";

const NOW = new Date("2026-12-28T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("withoutQuotes", () => {
  it.each([
    { name: "nothing quoted", text: "Sure.\n\nWhen?", shown: "Sure.\n\nWhen?" },
    { name: "a quote", text: "Sure.\n> Want to see it?\n> Ada", shown: "Sure." },
    {
      name: "a line that introduces the quote",
      text: "Sure.\n\nOn Mon, Ada <ada@example.com> wrote:\n\n> Want to see it?",
      shown: "Sure.",
    },
    {
      name: "a line in another language, with its own colon",
      text: "好的\n\n艾达写道：\n> Want to see it?",
      shown: "好的",
    },
    {
      name: "Outlook's line of underscores",
      text: "Sure.\n\n________________________________\nFrom: Ada\nSent: Monday\n\nWant to see it?",
      shown: "Sure.",
    },
    {
      name: "Outlook's older line",
      text: "Sure.\n\n-----Original Message-----\nFrom: Ada",
      shown: "Sure.",
    },
    {
      name: "an introduction that was wrapped",
      text: "Sure.\n\nOn Mon, Dec 28, 2026 at 12:00 PM Ada Example Long <ada@example.com>\nwrote:\n\n> Want to see it?",
      shown: "Sure.",
    },
    {
      name: "an introduction in another language, wrapped twice",
      text: "Gerne.\nAm Mo., 28. Dez. 2026 um 12:00 Uhr schrieb Ada Example von\nExample <\nada.example.1990@example.com>:\n> Want to see it?",
      shown: "Gerne.",
    },
    {
      name: "a short introduction right below their words",
      text: "Hi Ada,\n28.12.2026 at 10:30 works.\nAda wrote:\n> Want to see it?",
      shown: "Hi Ada,\n28.12.2026 at 10:30 works.",
    },
    {
      name: "a short introduction below a long line with a date",
      text: "Hi Ada,\nour old contract ends on 28.12.2026, so any day after that is fine for us\nAda wrote:\n> When?",
      shown: "Hi Ada,\nour old contract ends on 28.12.2026, so any day after that is fine for us",
    },
    {
      name: "a whole introduction right below their words",
      text: "Hi Ada,\nlet's talk on 28.12.2026 at 10:30, if that still works for all of you then\nOn 28.12.2026 12:00, Ada wrote:\n> Want to see it?",
      shown: "Hi Ada,\nlet's talk on 28.12.2026 at 10:30, if that still works for all of you then",
    },
    {
      name: "a quote with answers between its lines",
      text: "Hi Ada,\nMy answers are below.\n> Thursday?\nNo, Friday at 10.",
      shown: "Hi Ada,\nMy answers are below.\n> Thursday?\nNo, Friday at 10.",
    },
    {
      name: "answers between quoted lines, above Outlook's line",
      text: "> Thursday?\nNo, Friday.\n\n________________________________\nFrom: Ada",
      shown: "> Thursday?\nNo, Friday.",
    },
    { name: "a sign in the middle of a line", text: "a -> b\n x > y", shown: "a -> b\n x > y" },
    { name: "only a quote", text: "> Want to see it?", shown: "> Want to see it?" },
    {
      name: "only a quote and its introduction",
      text: "Ada wrote:\n> Want to see it?",
      shown: "Ada wrote:\n> Want to see it?",
    },
  ])("shows what the writer added to $name", ({ shown, text }) => {
    expect(withoutQuotes(text)).toBe(shown);
  });

  it("keeps the start of any text, and never all of nothing", () => {
    const line = fc.oneof(
      fc.constantFrom("> quoted", "Ada wrote:", "", "_".repeat(32)),
      fc.string(),
    );

    fc.assert(
      fc.property(fc.array(line), (lines) => {
        const text = lines.join("\n");
        const shown = withoutQuotes(text);

        expect(text).toContain(shown);
        expect(shown === "").toBe(text === "");
      }),
    );
  });

  it("never hides what stands between or below quoted lines", () => {
    const line = fc.oneof(fc.constantFrom("> quoted", "Ada wrote:", ""), fc.lorem());

    fc.assert(
      fc.property(fc.array(line), fc.lorem(), (lines, last) => {
        const text = [...lines, "> quoted", last, "> quoted"].join("\n");
        expect(withoutQuotes(text)).toBe(text);
      }),
    );
  });
});

describe("answerSubject", () => {
  it.each([
    ["Your invoices", "Re: Your invoices"],
    ["RE : Your invoices", "RE : Your invoices"],
    ["Recent invoices", "Re: Recent invoices"],
    [null, null],
  ])("answers %j with %j", (subject, answer) => {
    expect(answerSubject(subject)).toBe(answer);
  });
});

describe("momentAfter", () => {
  const at = (iso: string) => ({ occurredAt: new Date(iso) });
  const conversation = [at("2026-12-28T11:00:00.000Z"), at("2026-12-28T11:30:00.000Z")];

  it.each([
    {
      name: "its own time",
      wanted: "2026-12-28T11:45:00.000Z",
      moment: "2026-12-28T11:45:00.000Z",
    },
    { name: "now", wanted: "2030-01-01T00:00:00.000Z", moment: "2026-12-28T12:00:00.000Z" },
    {
      name: "just after the last message",
      wanted: "2020-01-01T00:00:00.000Z",
      moment: "2026-12-28T11:30:00.001Z",
    },
  ])("is $name", ({ moment, wanted }) => {
    expect(momentAfter(conversation, new Date(wanted)).toISOString()).toBe(moment);
  });
});
