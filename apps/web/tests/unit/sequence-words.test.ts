import {
  insertStep,
  ROOT_LINE,
  templateSteps,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import {
  deletedText,
  errorIn,
  gapHint,
  thingsToFix,
  wordsBefore,
} from "../../src/lib/sequence-words";
import { NO_LEADS } from "../support/sequence-fixture";

describe("wordsBefore", () => {
  it("names the step or the path that a gap comes after", () => {
    const steps = templateSteps("warm");
    const connect = steps.find(({ type }) => type === "connect")?.id ?? "";

    expect(wordsBefore(steps, { index: 0, line: ROOT_LINE })).toBe("New lead");
    expect(wordsBefore(steps, { index: 1, line: ROOT_LINE })).toBe("Visit profile");
    expect(wordsBefore(steps, { index: 0, line: connect })).toBe("Not accepted after 7 days");
    expect(wordsBefore(steps, { index: 1, line: connect })).toBe("Withdraw invitation");
  });

  it("falls back to the first card on a path that is gone, or that never split", () => {
    const { id, steps } = insertStep([], { index: 0, line: ROOT_LINE }, "visit");

    expect(wordsBefore(steps, { index: 0, line: "gone" })).toBe("New lead");
    expect(wordsBefore(steps, { index: 0, line: id })).toBe("New lead");
  });
});

describe("counting", () => {
  it("says how much went with a deleted step", () => {
    expect(deletedText("Email", 1)).toBe("Email deleted");
    expect(deletedText("Connect", 4)).toBe("Connect and 3 more deleted");
  });

  it("says how much there is to fix", () => {
    expect(thingsToFix(1)).toBe("1 thing to fix");
    expect(thingsToFix(3)).toBe("3 things to fix");
  });
});

describe("gapHint", () => {
  const leads = {
    ...NO_LEADS,
    checkedLeads: 8,
    knownFor: { ...NO_LEADS.knownFor, company: 7, first_name: 8 },
  };

  it("only speaks up about a detail that is missing", () => {
    expect(gapHint("first_name", leads)).toBeUndefined();
    expect(gapHint("company", leads)).toBe("known for 88%");
    expect(gapHint("sender_name", leads)).toBe("Not set");
    expect(gapHint("sender_name", { ...leads, senderName: "Maya" })).toBeUndefined();
  });

  it("has nothing to say without leads", () => {
    expect(gapHint("company", NO_LEADS)).toBeUndefined();
  });
});

describe("errorIn", () => {
  const problems: SequenceProblem[] = [
    { field: "text", id: "a", text: "Write a text" },
    { field: "subject", id: "a", text: "Write a subject" },
    { field: "text", id: "a", text: "{a} isn't a variable" },
  ];

  it("has every mistake of a field on its own line", () => {
    expect(errorIn(problems, "text")).toBe("Write a text\n{a} isn't a variable");
    expect(errorIn(problems, "html")).toBeNull();
  });
});
