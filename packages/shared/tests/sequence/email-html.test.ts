import type { SequenceStep } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  emailHtmlOf,
  fillHtml,
  htmlOfText,
  type SequenceStepSettings,
  updateStep,
} from "../../src/sequence/index.js";
import { newEmail } from "../../src/sequence/new-steps.js";
import { waitNothing } from "../../src/sequence/waits.js";
import { templateToken } from "../../src/utils/index.js";

const REFERENCE = /&#(\d+);/g;
const MARKUP = /[<>"'`=\s]|&(?!#\d+;)/;

const values = fc.string({ unit: "binary" });

function decoded(html: string): string {
  return html.replace(REFERENCE, (_, code) => String.fromCodePoint(Number(code)));
}

function htmlAfter(...changes: SequenceStepSettings[]): string {
  const email = newEmail(waitNothing());
  const [step] = changes.reduce<SequenceStep[]>(
    (steps, settings) => updateStep(steps, email.id, settings),
    [email],
  );

  return step !== undefined && "html" in step ? emailHtmlOf(step) : "";
}

describe("the HTML of an email", () => {
  it("follows the text until somebody edits it", () => {
    const text = { format: "html", text: "First words" } as const;

    expect(htmlAfter(text)).toContain("First words");
    expect(htmlAfter(text, { text: "Other words" })).toContain("Other words");
    expect(htmlAfter(text, { text: "Other words" })).not.toContain("First words");
    expect(htmlAfter(text, { html: "<p>Mine</p>" }, { text: "Later words" })).toBe("<p>Mine</p>");
    expect(htmlAfter(text, { html: "" })).toBe("");
  });

  it("is empty for an empty text", () => {
    expect(emailHtmlOf({ html: null, text: " \n" })).toBe("");
  });

  it("keeps the paragraphs and line breaks, and what looks like markup as text", () => {
    const html = htmlOfText("Hi {first_name},\n\n2 < 3 & 4 > 1\nBye\n\n\nMara\n");

    expect(html.match(/<p /g)).toHaveLength(3);
    expect(html).toContain(">Hi {first_name},</p>");
    expect(html).toContain(">2 &lt; 3 &amp; 4 &gt; 1<br>Bye</p>");
    expect(html).toContain(">Mara</p>");
  });
});

describe("filling HTML", () => {
  it("never lets a value become markup, in a text or in an attribute", () => {
    fc.assert(
      fc.property(values, (value) => {
        const token = templateToken("company");
        const [before, title, between, name, after] = fillHtml(
          `<a title="|${token}|" name=|${token}|>`,
          () => value,
        ).split("|");

        expect([before, between, after]).toEqual(['<a title="', '" name=', ">"]);
        expect(title).toBe(name);
        expect(title).not.toMatch(MARKUP);
        expect(decoded(title ?? "")).toBe(value);
      }),
    );
  });

  it("puts in the words after | as HTML, since the user wrote them", () => {
    expect(fillHtml("<p>{first_name|<b>there</b> &amp; you}</p>", () => null)).toBe(
      "<p><b>there</b> &amp; you</p>",
    );
  });

  it("leaves a variable that nobody knows, and braces that are none", () => {
    expect(fillHtml("<style>p{color:red}</style>{job_title}{nobody}", () => null)).toBe(
      "<style>p{color:red}</style>{job_title}{nobody}",
    );
  });
});
