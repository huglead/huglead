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
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { NO_PRESSES } from "../support/conversation-fixture";
import { afterTimers, buttonNamed, click, mount, unmountAll } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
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
const REPLY: LeadMessageDto = { ...DIRECT, channel: "reply" };

function show(children: ReactNode): HTMLElement {
  return mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ApiClientProvider, { children, fetch: vi.fn() }),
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

describe("a lead with several messages", () => {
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

    const selected = document.querySelector("[role=tab][aria-selected=true]");
    expect(selected?.textContent).toBe("Public reply");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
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
