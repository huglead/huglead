import { describe, expect, it } from "vitest";
import {
  mailtoHref,
  messageLink,
  shortSignalLabels,
  shownStatusOf,
  signalLabel,
  sourceLinkLabel,
} from "../../src/lib/lead-labels";

describe("shownStatusOf", () => {
  const sequence = { campaignId: "studios", isRunning: true, turn: null };

  it("says that a lead is in a sequence while they are on a step, in the list and the panel", () => {
    expect(shownStatusOf({ isInSequence: true, status: "ready" })).toBe("in_sequence");
    expect(shownStatusOf({ sequence, status: "contacted" })).toBe("in_sequence");
  });

  it("is their own status before and after", () => {
    expect(shownStatusOf({ status: "ready" })).toBe("ready");
    expect(shownStatusOf({ isInSequence: false, status: "replied" })).toBe("replied");
    expect(shownStatusOf({ sequence: null, status: "ready" })).toBe("ready");
    expect(shownStatusOf({ sequence: { ...sequence, isRunning: false }, status: "won" })).toBe(
      "won",
    );
  });
});

describe("signalLabel", () => {
  it("names the place of what a person wrote, and not of an event", () => {
    expect(signalLabel({ kind: "asking", source: "x" })).toBe("Asked on X");
    expect(signalLabel({ kind: "hiring", source: "linkedin" })).toBe("Hiring");
  });
});

describe("shortSignalLabels", () => {
  it("leaves room for the reason in a list, and still tells every kind of signal apart", () => {
    const labels = Object.values(shortSignalLabels);

    expect(shortSignalLabels.engaging).toBe("Engaged");
    expect(shortSignalLabels.engaging_own).toBe("Engaged with you");
    expect(new Set(labels).size).toBe(labels.length);
    expect(Math.max(...labels.map(({ length }) => length))).toBeLessThanOrEqual(16);
  });
});

describe("sourceLinkLabel", () => {
  it("names the site a link opens, except for a page anywhere on the web", () => {
    expect(sourceLinkLabel("reddit")).toBe("Open on Reddit");
    expect(sourceLinkLabel("web")).toBe("Open page");
  });
});

describe("mailtoHref", () => {
  it("fills in a subject only when there is one", () => {
    expect(mailtoHref("robin@orbit.example", "Two & more?")).toBe(
      "mailto:robin@orbit.example?subject=Two%20%26%20more%3F",
    );
    expect(mailtoHref("robin@orbit.example", null)).toBe("mailto:robin@orbit.example");
  });
});

describe("messageLink", () => {
  it("opens the place to write to, and an email with its subject filled in", () => {
    const direct = { channel: "direct", sendTo: "https://x.com/robin", subject: null } as const;
    const email = { channel: "email", sendTo: "robin@orbit.example" } as const;

    expect(messageLink(direct)?.href).toBe("https://x.com/robin");
    expect(messageLink({ ...email, subject: "Two & more?" })?.href).toBe(
      "mailto:robin@orbit.example?subject=Two%20%26%20more%3F",
    );
    expect(messageLink({ ...email, subject: null })?.href).toBe(
      "mailto:robin@orbit.example?subject=",
    );
    expect(messageLink({ ...direct, sendTo: null })).toBeNull();
  });
});
