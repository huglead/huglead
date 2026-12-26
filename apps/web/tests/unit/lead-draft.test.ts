import type { LeadMessageDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { leadRefreshMs, type OpenRequest, shownDraft } from "../../src/lib/lead-draft";
import { leadDetailsFixture } from "../support/lead-preview-fixture";

const MESSAGE: LeadMessageDto = {
  channel: "direct",
  sendTo: null,
  sent: false,
  subject: null,
  text: "Hi Robin",
};
const OPENED: OpenRequest = { isRetry: false, status: "success" };

describe("leadRefreshMs", () => {
  it("looks every 2 seconds while a draft is written, and every 15 while the lead is looked up", () => {
    expect(leadRefreshMs({ draft: "drafting", status: "ready" })).toBe(2000);
    expect(leadRefreshMs({ draft: null, status: "new" })).toBe(15_000);
  });

  it.each([null, "failed", "limit_reached"] as const)(
    "stops looking when a ready lead's draft is %s",
    (draft) => {
      expect(leadRefreshMs({ draft, status: "ready" })).toBe(false);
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
