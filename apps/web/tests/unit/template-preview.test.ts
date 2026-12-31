// @vitest-environment happy-dom
import type { LeadMessageDto } from "@huglead/shared/dtos";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TemplatePreview } from "../../src/components/organizations/messages/TemplatePreview";
import { buttonNamed, click, mount, shownTab, unmountAll } from "../support/dom";
import { emailRows } from "../support/lead-panel";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const LEAD_ID = "5b0f2c1e-2f0f-4a7b-8f55-0c3f1f1a7d10";
const EMAIL: LeadMessageDto = {
  channel: "email",
  sendTo: "robin@orbit.example",
  sent: false,
  subject: "Late payers",
  text: "Hi Robin",
};
const DIRECT: LeadMessageDto = {
  channel: "direct",
  sendTo: "https://linkedin.com/in/robin",
  sent: false,
  subject: null,
  text: "Hey Robin",
};

function preview(messages: LeadMessageDto[]): HTMLElement {
  return mount(
    createElement(TemplatePreview, {
      chosenLeadId: null,
      emptyNote: null,
      hasFailed: false,
      onChooseLead: vi.fn(),
      onRetry: vi.fn(),
      preview: {
        checkedLeads: 1,
        choices: [{ id: LEAD_ID, isReached: true, name: "Robin Orbit", source: null }],
        lead: { id: LEAD_ID, isDisclosureAdded: false, messages, templateIssue: null },
        missing: [],
        reachedLeads: 1,
        tooLongLeads: 0,
      },
    }),
  );
}

afterEach(unmountAll);

describe("the preview of a campaign's messages", () => {
  it("shows an email with its subject and no address", () => {
    const { textContent } = preview([EMAIL, DIRECT]);

    expect(emailRows()).toEqual(["New email", "Subject: Late payers"]);
    expect(textContent).toContain("Hi Robin");
    expect(textContent).not.toContain("robin@orbit.example");
  });

  it("has the tabs of a lead, with a plain direct message", () => {
    preview([EMAIL, DIRECT]);
    click(buttonNamed("Direct message"));

    expect(document.querySelector("[role=tablist]")?.getAttribute("aria-label")).toBe(
      "Where to send it",
    );
    expect(shownTab()).toEqual({ name: "Direct message", panel: "Hey Robin" });
  });

  it("names the channel of a single message unless it already looks like an email", () => {
    expect(preview([DIRECT]).textContent).toContain("Direct message");
    unmountAll();
    expect(preview([EMAIL]).querySelector("[role=tablist]")).toBeNull();
    expect(emailRows()).toEqual(["New email", "Subject: Late payers"]);
  });
});
