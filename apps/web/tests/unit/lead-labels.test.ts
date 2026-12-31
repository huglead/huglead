import { describe, expect, it } from "vitest";
import {
  mailtoHref,
  messageLink,
  shortSignalLabels,
  signalHint,
  signalLabel,
  sourceLinkLabel,
} from "../../src/lib/lead-labels";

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

describe("signalHint", () => {
  const REASON = "Waits weeks for clients to pay";

  it("gives the reason Huglead noted for the signal", () => {
    expect(signalHint({ text: "Any tips?", whyNow: REASON }, "Another reason")).toEqual({
      isReason: true,
      text: REASON,
    });
  });

  it("starts the text instead when the reason is already said, or was never noted", () => {
    const start = { isReason: false, text: "Clients pay late. Any tips?" };
    const text = "  Clients pay late.\n\nAny tips?";

    expect(signalHint({ text, whyNow: REASON }, REASON)).toEqual(start);
    expect(signalHint({ text, whyNow: null }, REASON)).toEqual(start);
  });

  it("keeps the line short, without cutting a character in two", () => {
    expect(signalHint({ text: "\u{1F600}".repeat(500), whyNow: null }, null)?.text).toBe(
      "\u{1F600}".repeat(120),
    );
  });

  it("repeats the reason rather than saying nothing, and needs one of the two", () => {
    expect(signalHint({ text: null, whyNow: REASON }, REASON)?.text).toBe(REASON);
    expect(signalHint({ text: " ", whyNow: null }, REASON)).toBeNull();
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
