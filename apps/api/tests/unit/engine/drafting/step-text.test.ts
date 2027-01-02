import { sequenceLimits } from "@huglead/shared/sequence";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type StepTextKind,
  stepTextProblems,
  type WrittenText,
} from "../../../../src/engine/drafting/step-text.js";

const POST = "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001";
const { MAX_HTML_LENGTH, MAX_TEXT_LENGTH } = sequenceLimits;

function problemsOf(
  written: Partial<WrittenText>,
  { earlierTexts = [], kind = "message" }: { earlierTexts?: string[]; kind?: StepTextKind } = {},
) {
  return stepTextProblems(
    { html: null, subject: null, text: "How do you invoice?", ...written },
    { earlierTexts, kind, sendTo: POST },
  );
}

describe("the last check of a text", () => {
  it.each<[string, Partial<WrittenText>, StepTextKind]>([
    ["a message", {}, "message"],
    ["an email", { subject: "Your invoices" }, "email"],
    ["a Follow-up", { subject: null, text: "x".repeat(MAX_TEXT_LENGTH.email) }, "followup"],
    ["a comment", {}, "comment"],
    ["HTML with braces of its own", { html: "<style>p { color: red }</style>" }, "email"],
    [
      "HTML whose plain text is long",
      { html: "<p>Hi</p>", text: "x".repeat(MAX_TEXT_LENGTH.email + 1) },
      "email",
    ],
  ])("lets %s through", (_name, written, kind) => {
    expect(problemsOf(written, { kind })).toEqual([]);
  });

  it.each<[string, Partial<WrittenText>, StepTextKind, string]>([
    ["nothing", { text: " \n" }, "message", "empty"],
    ["an email without a subject", { subject: " " }, "email", "empty"],
    ["a note over 200", { text: "x".repeat(MAX_TEXT_LENGTH.note + 1) }, "note", "too_long"],
    ["a long subject", { subject: "x".repeat(101) }, "email", "too_long"],
    ["long HTML", { html: "x".repeat(MAX_HTML_LENGTH + 1) }, "email", "too_long"],
    ["a variable", { text: "Hi {first_name}" }, "message", "placeholder"],
    ["a bracket", { text: "Hi [name" }, "message", "placeholder"],
    ["a variable in the subject", { subject: "For {company}" }, "email", "placeholder"],
    ["one in the subject of HTML", { html: "", subject: "{company}" }, "email", "placeholder"],
    ["a variable in HTML", { html: "<p>{first_name}</p>" }, "email", "placeholder"],
    ["an unknown one in HTML", { html: "<p>{city}</p>" }, "email", "placeholder"],
    ["a mention in a comment", { text: "Thanks @odalys" }, "comment", "link"],
  ])("keeps %s back", (_name, written, kind, problem) => {
    expect(problemsOf(written, { kind })).toEqual([problem]);
  });

  it("never lets a text through that the lead got already, however it is typed", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z][A-Za-z ?.!]{0,60}$/u),
        fc.stringMatching(/^[ \n]{0,3}$/u),
        fc.array(fc.lorem(), { maxLength: 3 }),
        (text, space, others) => {
          const earlierTexts = [...others, `${space}${text.toUpperCase()}`];
          expect(problemsOf({ text: `${text}${space}` }, { earlierTexts })).toContain("repeated");
        },
      ),
    );
  });
});
