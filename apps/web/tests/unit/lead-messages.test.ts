// @vitest-environment happy-dom
import type { LeadDetailsDto, LeadMessageDto } from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeadMessages } from "../../src/components/leads/LeadMessages";
import type { AnswerLead, LeadAnswers } from "../../src/hooks/useAnswerLead";
import type { ChangeLead } from "../../src/hooks/useChangeLead";
import type { LeadSender } from "../../src/hooks/useLeadSender";
import type { OpenLead } from "../../src/hooks/useOpenLead";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { NO_PRESSES } from "../support/conversation-fixture";
import {
  afterTimers,
  buttonNamed,
  click,
  mount,
  press,
  shownTab,
  unmountAll,
} from "../support/dom";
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
const sender: LeadSender = {
  act: vi.fn(),
  facts: {
    conversation: undefined,
    isUnreadable: false,
    presses: NO_PRESSES,
    sending: { status: "off" },
  },
  lead: { leadId: "lead", organizationId: "organization" },
  statusOf: () => "idle",
};
const answer: AnswerLead = {
  draft: null,
  isSending: false,
  markSent: vi.fn(),
  markSentStatus: "idle",
  notice: null,
  send: vi.fn(),
  write: vi.fn(),
};
const answers: LeadAnswers = { direct: answer, email: answer };
const openLead: OpenLead = { request: { isRetry: false, status: "success" }, retry };

const DIRECT: LeadMessageDto = {
  channel: "direct",
  sendTo: "https://linkedin.com/in/robin",
  sent: false,
  subject: null,
  text: "Hi Robin",
};
const REPLY: LeadMessageDto = { ...DIRECT, channel: "reply", text: "Same here" };
const EMAIL: LeadMessageDto = {
  ...DIRECT,
  channel: "email",
  sendTo: "robin@orbit.example",
  subject: "Late payers",
  text: "Hello Robin",
};

function show(children: ReactNode): HTMLElement {
  return mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ApiClientProvider, {
        children: createElement(ActiveOrganizationProvider, {
          children,
          organization: ORGANIZATION,
        }),
        fetch: vi.fn(),
      }),
    ),
  );
}

function open(lead: Partial<LeadDetailsDto>): HTMLElement {
  return show(
    createElement(LeadMessages, {
      answers,
      changeLead,
      lead: leadDetailsFixture(lead),
      openLead,
      sender,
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

describe("a lead with one message", () => {
  it("has no tabs, and names the message only for a screen reader", () => {
    const { textContent } = open({ messages: [DIRECT] });

    expect(document.querySelector("[role=tablist]")).toBeNull();
    expect(document.querySelector("h3")?.textContent).toBe("Direct message");
    expect(document.querySelector("h3")?.classList).toContain("sr-only");
    expect(textContent).not.toContain("Suggested message");
  });
});

describe("a lead with several messages", () => {
  it("has tabs that follow the arrow keys", async () => {
    open({ messages: [EMAIL, DIRECT, REPLY] });
    expect(document.querySelector("[role=tablist]")?.getAttribute("aria-label")).toBe(
      "Where to send it",
    );
    expect(shownTab()).toEqual({ name: "Email", panel: expect.stringContaining("New email") });

    click(buttonNamed("Email"));
    press("ArrowRight");
    await afterTimers();
    expect(shownTab()).toEqual({
      name: "Direct message",
      panel: expect.stringMatching(/^Hi Robin/u),
    });

    press("ArrowRight");
    await afterTimers();
    expect(shownTab()).toEqual({
      name: "Public reply",
      panel: expect.stringMatching(/^Same here/u),
    });

    press("ArrowLeft");
    await afterTimers();
    expect(shownTab().name).toBe("Direct message");
  });

  it("stays on the message that was just sent, which then comes first", async () => {
    const warn = vi.spyOn(console, "error");
    let markSent: () => void;
    const Messages = () => {
      const [isSent, setIsSent] = useState(false);
      markSent = () => setIsSent(true);
      const messages = isSent ? [{ ...REPLY, sent: true }, DIRECT] : [DIRECT, REPLY];

      return createElement(LeadMessages, {
        answers,
        changeLead,
        lead: leadDetailsFixture({ messages }),
        openLead,
        sender,
      });
    };
    show(createElement(Messages));

    click(buttonNamed("Public reply"));
    act(() => markSent());
    await afterTimers();

    expect(shownTab().name).toBe("Public reply");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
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
