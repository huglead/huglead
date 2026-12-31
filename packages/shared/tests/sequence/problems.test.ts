import type { SequenceStep } from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type LongestValues,
  longestLengthOf,
  sequenceProblems,
  templateSteps,
} from "../../src/sequence/index.js";
import {
  newConnect,
  newEmail,
  newFollowUp,
  newMessage,
  newPlainStep,
} from "../../src/sequence/new-steps.js";
import { waitNothing } from "../../src/sequence/waits.js";

const now = waitNothing();

const NOBODY: LongestValues = {
  company: null,
  first_name: null,
  job_title: null,
  last_name: null,
  sender_name: null,
};
const LONGEST: LongestValues = {
  ...NOBODY,
  company: "Bright Smile Dental",
  first_name: "Alexandra",
};

function problemsIn(...steps: SequenceStep[]): [string, string][] {
  return sequenceProblems(steps, LONGEST).map(({ field, text }) => [field, text]);
}

describe("what is missing before the start", () => {
  it("is a first step in an empty sequence", () => {
    expect(sequenceProblems([], NOBODY)).toEqual([
      { field: "place", id: null, text: "Add a first step" },
    ]);
  });

  it("is nothing in the ready-made ones", () => {
    expect(sequenceProblems(templateSteps("both"), LONGEST)).toEqual([]);
  });

  it("is what somebody left empty, a mistake in every field", () => {
    const own = { mode: "own", text: " " } as const;

    expect(
      problemsIn(
        { ...newConnect(now), ...own, note: true },
        { ...newMessage(now), ...own },
        { ...newPlainStep("comment", now), ...own },
        { ...newEmail(now), ...own, subject: "" },
        { ...newFollowUp(now), ...own, format: "html" },
      ),
    ).toEqual([
      ["text", "Write the note"],
      ["text", "Write the message"],
      ["text", "Write the comment"],
      ["subject", "Write a subject"],
      ["text", "Write the email"],
      ["html", "Write the email"],
    ]);
  });

  it("is nothing in a text that Huglead writes, or in a note that nobody gets", () => {
    expect(
      problemsIn({ ...newConnect(now), mode: "own", text: "" }, newPlainStep("visit", now), {
        ...newMessage(now),
        text: "",
      }),
    ).toEqual([]);
  });

  it("names every variable that is none, and how much is too long", () => {
    const text = `{nobody} [name] ${"x".repeat(1000)} {nobody} {first_name|}`;

    expect(
      problemsIn({ ...newConnect(now), side: [] }, { ...newMessage(now), mode: "own", text }),
    ).toEqual([
      ["text", "{nobody} isn't a variable"],
      ["text", "[name] isn't a variable"],
      ["text", "{first_name|} can't be filled in"],
      ["text", "39 characters too long"],
    ]);
    expect(
      problemsIn({ ...newEmail(now), mode: "own", subject: "a } b", text: "x".repeat(2001) }),
    ).toEqual([
      ["subject", "Use { } and [ ] only for variables from the list."],
      ["text", "1 character too long"],
    ]);
  });

  it("lets HTML have braces and brackets of its own", () => {
    const html =
      "<!--[if mso]><![endif]--><style>p{color:red}</style><p>{company} {nobody} {{ x }}</p>";

    expect(
      problemsIn({ ...newEmail(now), format: "html", html, mode: "own", text: "[not used]" }),
    ).toEqual([["html", "{nobody} isn't a variable"]]);
  });

  it("is a step at a place where it can't stand", () => {
    const message = newMessage(now);
    expect(sequenceProblems([message], NOBODY)).toEqual([
      { field: "place", id: message.id, text: "Only after they accept" },
    ]);
  });
});

describe("the length of a text", () => {
  it("is the one for the lead with the longest details", () => {
    expect(longestLengthOf("Hi {first_name}", LONGEST)).toBe("Hi Alexandra".length);
    expect(longestLengthOf("Hi {first_name|there}", LONGEST)).toBe("Hi Alexandra".length);
    expect(longestLengthOf("{first_name|everybody in the room}", LONGEST)).toBe(
      "everybody in the room".length,
    );
    expect(longestLengthOf("{job_title|friend}", LONGEST)).toBe("friend".length);
    expect(longestLengthOf("{job_title}", LONGEST)).toBe("{job_title}".length);
  });

  it("is its own without variables", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        fc.pre(!text.includes("{"));
        expect(longestLengthOf(text, LONGEST)).toBe(text.length);
      }),
    );
  });
});
