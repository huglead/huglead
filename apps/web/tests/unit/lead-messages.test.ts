// @vitest-environment happy-dom
import type { LeadDetailsDto, LeadMessageDto } from "@huglead/shared/dtos";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeadMessages } from "../../src/components/leads/LeadMessages";
import type { ChangeLead } from "../../src/hooks/useChangeLead";
import type { OpenLead } from "../../src/hooks/useOpenLead";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const change = vi.fn<ChangeLead["change"]>();
const retry = vi.fn<OpenLead["retry"]>();
const changeLead: ChangeLead = { change, pendingRejection: undefined, statusOf: () => "idle" };
const openLead: OpenLead = { request: { isRetry: false, status: "success" }, retry };

const DIRECT: LeadMessageDto = {
  channel: "direct",
  sendTo: "https://linkedin.com/in/robin",
  sent: false,
  subject: null,
  text: "Hi Robin",
};
const REPLY: LeadMessageDto = { ...DIRECT, channel: "reply" };

function open(lead: Partial<LeadDetailsDto>): HTMLElement {
  return mount(
    createElement(ActiveOrganizationProvider, {
      children: createElement(LeadMessages, {
        changeLead,
        lead: leadDetailsFixture(lead),
        openLead,
      }),
      organization: ORGANIZATION,
    }),
  );
}

function buttons(): (string | null)[] {
  return [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
}

afterEach(() => {
  unmountAll();
  change.mockReset();
  retry.mockReset();
});

describe("a message that isn't written yet", () => {
  it("shows that it is being drafted, with nothing to press", () => {
    const { textContent } = open({ draft: "drafting" });

    expect(textContent).toContain("Drafting a reply…");
    expect(buttons()).toEqual([]);
  });

  it("keeps the message that is there while the other channel is written", () => {
    const { textContent } = open({ draft: "drafting", messages: [DIRECT] });

    expect(textContent).toMatch(/Hi Robin.*Drafting a reply…/u);
    expect(buttons()).toEqual(["Copy", "Mark as sent"]);
  });

  it("can be tried again after it failed, or marked as sent without it", () => {
    const { textContent } = open({ draft: "failed" });
    click(buttonNamed("Try again"));
    click(buttonNamed("Mark as sent"));

    expect(textContent).toContain("We couldn't write this reply.");
    expect(retry).toHaveBeenCalledOnce();
    expect(change).toHaveBeenCalledExactlyOnceWith(
      { message: {}, type: "mark_sent" },
      expect.anything(),
    );
  });

  it("offers no other try once the month's limit is reached", () => {
    const { textContent } = open({ draft: "limit_reached" });

    expect(textContent).toContain("You've reached this month's limit for new messages.");
    expect(buttons()).toEqual(["Mark as sent"]);
  });

  it("waits for a lead that is still looked up", () => {
    const { textContent } = open({ status: "new" });

    expect(textContent).toContain("Huglead is still looking this person up.");
    expect(buttons()).toEqual([]);
  });
});

describe("a template that doesn't fit the lead", () => {
  it("is opened in the lead's own campaign", () => {
    const campaign = { id: "8c2f4f0a-6f4e-4f0f-9f55-3d2d0f5c9b10", name: "Clinics" };
    const { textContent } = open({
      campaign,
      status: "ready",
      templateIssue: { missing: ["company"], tooLong: [] },
    });

    expect(textContent).toContain("Open the template");
    expect(document.querySelector("a")?.getAttribute("href")).toBe(
      `/acme/settings/messages?campaign=${campaign.id}`,
    );
  });
});

describe("taking back that a lead was contacted", () => {
  it("is possible when none of the messages is known to be the one that was sent", () => {
    open({ messages: [DIRECT, REPLY], status: "contacted" });

    click(buttonNamed("Undo"));

    expect(change).toHaveBeenCalledExactlyOnceWith({ type: "undo_sent" }, expect.anything());
  });

  it("is offered once, at the message that was sent", () => {
    open({ messages: [{ ...DIRECT, sent: true }, REPLY], status: "contacted" });

    expect(buttons().filter((name) => name === "Undo")).toHaveLength(1);
  });

  it("is not offered before the lead was contacted, or after it replied", () => {
    open({ messages: [DIRECT], status: "ready" });
    open({ messages: [DIRECT], status: "replied" });

    expect(buttons()).not.toContain("Undo");
  });
});
