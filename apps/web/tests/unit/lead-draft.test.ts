import type { LeadMessageDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import {
  leadRefreshMs,
  openedForOf,
  openPurposeOf,
  type OpenRequest,
  shownDraft,
} from "../../src/lib/lead-draft";
import { contactFixture, leadDetailsFixture } from "../support/lead-preview-fixture";

const MESSAGE: LeadMessageDto = {
  channel: "direct",
  sendTo: null,
  sent: false,
  subject: null,
  text: "Hi Robin",
};
const OPENED: OpenRequest = { isRetry: false, status: "success" };

describe("openPurposeOf", () => {
  it("opens a ready lead for its message, and one further along for its company", () => {
    expect(openPurposeOf({ status: "ready" })).toBe("message");
    for (const status of ["contacted", "replied", "meeting", "won"] as const) {
      expect(openPurposeOf({ status })).toBe("company");
    }
  });

  it("writes nothing for a lead on a step, until the sequence is over for them", () => {
    const sequence = { campaignId: "studios", isRunning: true, turn: null };

    expect(openPurposeOf({ sequence, status: "ready" })).toBe("company");
    expect(openPurposeOf({ sequence: { ...sequence, isRunning: false }, status: "ready" })).toBe(
      "message",
    );
  });

  it.each(["new", "hidden", "rejected"] as const)("never opens one that is %s", (status) => {
    expect(openPurposeOf({ status })).toBeNull();
  });

  it("waits until the lead is known", () => {
    expect(openPurposeOf(undefined)).toBeNull();
  });
});

describe("openedForOf", () => {
  const lead = leadDetailsFixture();
  const found = contactFixture({ foundFrom: "added_details" });

  it.each([
    ["an email", { contact: contactFixture({ email: "robin@orbit.example" }) }],
    ["another company", { company: "Nova" }],
    ["a found person", { contact: found }],
    ["another name", { name: "Kim Comet" }],
  ])("tells the server again about %s", (_, change) => {
    expect(openedForOf({ ...lead, ...change })).not.toBe(openedForOf(lead));
  });

  it("does not for what changes no message or company", () => {
    const suggested = contactFixture({ suggestedProfileUrl: "https://x.com/robin_orbit" });

    expect(openedForOf({ ...lead, contact: suggested })).toBe(openedForOf(lead));
  });
});

describe("leadRefreshMs", () => {
  it("looks every 2 seconds while something is made for the reader, and every 15 before that", () => {
    const lead = leadDetailsFixture({ status: "contacted" });

    expect(leadRefreshMs(leadDetailsFixture({ draft: "drafting" }))).toBe(2000);
    expect(leadRefreshMs({ ...lead, companyLookup: "searching" })).toBe(2000);
    expect(leadRefreshMs({ ...lead, contactSearch: "searching" })).toBe(2000);
    expect(leadRefreshMs(leadDetailsFixture({ status: "new" }))).toBe(15_000);
    expect(leadRefreshMs(lead)).toBe(false);
  });

  it.each([null, "failed", "limit_reached"] as const)(
    "stops looking when a ready lead's draft is %s",
    (draft) => {
      expect(leadRefreshMs(leadDetailsFixture({ draft }))).toBe(false);
    },
  );
});

describe("shownDraft", () => {
  it.each(["drafting", "failed", "limit_reached"] as const)(
    "shows what the server says about a draft: %s",
    (draft) => {
      expect(shownDraft(leadDetailsFixture({ draft }), OPENED)).toBe(draft);
      expect(shownDraft(leadDetailsFixture({ draft, messages: [MESSAGE] }), OPENED)).toBe(draft);
    },
  );

  it.each([
    ["idle", "drafting"],
    ["pending", "drafting"],
    ["error", "failed"],
    ["success", null],
  ] as const)("shows for a ready lead without a message, opening it %s: %s", (status, shown) => {
    expect(shownDraft(leadDetailsFixture(), { isRetry: false, status })).toBe(shown);
  });

  it("shows nothing beside a message that is there, however opening it went", () => {
    const lead = leadDetailsFixture({ messages: [MESSAGE] });

    expect(shownDraft(lead, { isRetry: false, status: "pending" })).toBeNull();
    expect(shownDraft(lead, { isRetry: false, status: "error" })).toBeNull();
  });

  it("shows the draft as running from the press on Try again, and as failed when that fails", () => {
    const lead = leadDetailsFixture({ draft: "failed" });

    expect(shownDraft(lead, { isRetry: true, status: "pending" })).toBe("drafting");
    expect(shownDraft(lead, { isRetry: true, status: "error" })).toBe("failed");
  });

  it("shows nothing for a lead that gets no draft", () => {
    const retrying: OpenRequest = { isRetry: true, status: "pending" };
    const templateIssue = { missing: ["company" as const], tooLong: [] };

    expect(shownDraft(leadDetailsFixture({ status: "new" }), retrying)).toBeNull();
    expect(shownDraft(leadDetailsFixture({ status: "rejected" }), retrying)).toBeNull();
    expect(shownDraft(leadDetailsFixture({ templateIssue }), retrying)).toBeNull();
  });
});
