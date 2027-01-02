// @vitest-environment happy-dom
import type { SequenceLeadsDto, SequenceStep } from "@huglead/shared/dtos";
import {
  insertStep,
  ROOT_LINE,
  updateStep,
  type SequenceStepSettings,
} from "@huglead/shared/sequence";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { emailPreview, type EmailPreview, type EmailStep } from "../../src/lib/email-preview";

const NORA = {
  company: "Seaview Dental",
  first_name: "Nora",
  job_title: null,
  last_name: "Lind",
  sender_name: "Maya",
};
const OWN = { mode: "own", subject: "Bookings at {company}" } as const;
const FIRST = { index: 0, line: ROOT_LINE };
const SECOND = { index: 1, line: ROOT_LINE };

function emailIn(steps: readonly SequenceStep[], id: string): EmailStep {
  const step = steps.find((other) => other.id === id);

  if (step?.type !== "email" && step?.type !== "followup") {
    throw new Error("There is no such email");
  }

  return step;
}

function previewOf(
  settings: SequenceStepSettings,
  best: SequenceLeadsDto["best"] = NORA,
): EmailPreview {
  const added = insertStep([], FIRST, "email");
  const steps = updateStep(added.steps, added.id, settings);

  return emailPreview({
    leads: { best },
    step: emailIn(steps, added.id),
    steps,
    threadId: added.id,
  });
}

function followUpSubject(settings: SequenceStepSettings, isAlone = false): string {
  const email = insertStep([], FIRST, "email");
  const followUp = insertStep(updateStep(email.steps, email.id, settings), SECOND, "followup");

  return emailPreview({
    leads: { best: NORA },
    step: emailIn(followUp.steps, followUp.id),
    steps: followUp.steps,
    threadId: isAlone ? null : email.id,
  }).subject;
}

function documentOf({ page }: EmailPreview): Document {
  return new DOMParser().parseFromString(page, "text/html");
}

function textOf(preview: EmailPreview): string | undefined {
  return documentOf(preview).querySelector("p")?.textContent;
}

describe("the subject", () => {
  it("is filled in for the best lead, or with the names of the variables", () => {
    expect(previewOf(OWN).subject).toBe("Bookings at Seaview Dental");
    expect(previewOf(OWN, null).subject).toBe("Bookings at Company");
    expect(previewOf({ mode: "own", subject: "For a {job_title|manager}" }).subject).toBe(
      "For a manager",
    );
  });

  it("says who writes it, and when there is none", () => {
    expect(previewOf({ mode: "ai" }).subject).toBe("Huglead writes the subject");
    expect(previewOf({ mode: "own", subject: "  " }).subject).toBe("No subject");
  });

  it("of a follow-up is the one of its email", () => {
    expect(followUpSubject(OWN)).toBe("Re: Bookings at Seaview Dental");
    expect(followUpSubject({ mode: "ai" })).toBe("Huglead writes the subject");
    expect(followUpSubject({ mode: "own", subject: "" })).toBe("No subject");
    expect(followUpSubject(OWN, true)).toBe("No subject");
  });
});

describe("the page", () => {
  it("is filled in for the best lead", () => {
    const html = "<p>Hi {first_name|there}, {job_title|a manager} at {company}, {job_title}</p>";

    expect(textOf(previewOf({ format: "html", html, mode: "own" }))).toBe(
      "Hi Nora, a manager at Seaview Dental, Job title",
    );
    expect(textOf(previewOf({ format: "html", html, mode: "own" }, null))).toBe(
      "Hi there, a manager at Company, Job title",
    );
  });

  it("starts with a policy that allows pictures and styles only, before any of the user's HTML", () => {
    const { page } = previewOf({ html: "<script>alert(1)</script>", mode: "own" });

    expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf("<script>"));
    expect(
      documentOf({ page, subject: "" }).querySelector("meta[http-equiv]")?.getAttribute("content"),
    ).toBe("default-src 'none'; img-src data: https:; style-src 'unsafe-inline'");
  });

  it("never turns a value of a lead into markup", () => {
    const html = "<p title=\"{company}\">{first_name}</p><i title='{last_name}'>{job_title}</i>";
    const bits = fc.constantFrom(
      "<script>",
      "</p>",
      '"',
      "'",
      ">",
      "&lt;",
      "&",
      " onclick=",
      "é",
      "{",
    );
    const anyValue = fc
      .array(fc.oneof(bits, fc.string()), { minLength: 1 })
      .map((parts) => parts.join("").replaceAll(/[\0\r]/g, ""))
      .filter((value) => value.trim() !== "");

    fc.assert(
      fc.property(anyValue, (value) => {
        const best = {
          company: value,
          first_name: value,
          job_title: value,
          last_name: value,
          sender_name: value,
        };
        const page = documentOf(previewOf({ format: "html", html, mode: "own" }, best));

        expect([...page.querySelectorAll("*")].map(({ tagName }) => tagName).toSorted()).toEqual([
          "BASE",
          "BODY",
          "HEAD",
          "HTML",
          "I",
          "META",
          "META",
          "P",
          "STYLE",
        ]);
        expect(page.querySelector("p")?.getAttributeNames()).toEqual(["title"]);
        expect(page.querySelector("i")?.getAttributeNames()).toEqual(["title"]);
      }),
    );
  });
});
