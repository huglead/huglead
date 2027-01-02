// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadDetailsDto,
  LeadMessageDto,
  LeadSequenceDto,
} from "@huglead/shared/dtos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationFixture, conversationMessageFixture } from "../support/conversation-fixture";
import { unmountAll, wait } from "../support/dom";
import {
  ANSWERED_MS,
  answerWith,
  LEAD_ID,
  openLeadPanel,
  sendingFrom,
  shownText,
} from "../support/lead-panel";
import { CAMPAIGN, leadDetailsFixture } from "../support/lead-preview-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const NOW = new Date("2026-12-28T12:00:00.000Z").getTime();
const IN_THREE_HOURS = new Date(NOW + 3 * time.ONE_HOUR).toISOString();
const DRAFT: LeadMessageDto = {
  channel: "email",
  sendTo: "robin@orbit.example",
  sent: false,
  subject: "Late payers",
  text: "Words nobody should send by hand",
};
const TURN: NonNullable<LeadSequenceDto["turn"]> = {
  at: IN_THREE_HOURS,
  heldBy: null,
  isAsked: false,
  type: "message",
};
const RUNNING: LeadSequenceDto = { campaignId: CAMPAIGN.id, isRunning: true, turn: TURN };

let conversation: LeadConversationDto;
let lead: LeadDetailsDto;
let calls: string[];

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  calls.push(`${init?.method ?? "GET"} ${pathname.split("/").at(-1) ?? ""}`);

  if (pathname.endsWith("/sending")) {
    return answerWith(sendingFrom("email", "connected"));
  }

  return answerWith(pathname.endsWith("/conversation") ? conversation : lead);
};

function sectionNamed(title: string): HTMLElement | undefined {
  return [...document.querySelectorAll("section")].find(
    (section) => section.querySelector("h3, h4")?.textContent === title,
  );
}

function sequenceLink(): string | null | undefined {
  return [...document.querySelectorAll("a")]
    .find(({ textContent }) => textContent === "Open in sequence")
    ?.getAttribute("href");
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  calls = [];
  conversation = conversationFixture([]);
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [DRAFT], sequence: RUNNING });
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("the panel of a lead in a sequence", () => {
  it("shows the next step and when it goes out, in the place of a message to send", async () => {
    await openLeadPanel(answerCall);

    expect(shownText()).toContain("In sequence");
    expect(sectionNamed("Sequence")?.textContent).toContain("MessageIn 3 hours");
    expect(shownText()).not.toContain(DRAFT.text);
    expect(sequenceLink()).toBe(`/acme/settings/sequence?campaign=${CAMPAIGN.id}&lead=${LEAD_ID}`);
    expect(calls).not.toContain("POST message");
  });

  it.each<[LeadSequenceDto["turn"], string]>([
    [{ ...TURN, isAsked: true, type: "connect" }, "Waiting for an answer, 3 hours left"],
    [{ ...TURN, heldBy: "paused" }, "MessagePaused"],
    [null, "Open in sequence"],
  ])("tells what it waits for: %j", async (turn, expected) => {
    lead = leadDetailsFixture({ id: LEAD_ID, sequence: { ...RUNNING, turn } });
    await openLeadPanel(answerCall);

    expect(sectionNamed("Sequence")?.textContent).toContain(expected);
  });

  it("shows what was sent and what they answered, once they are handed back", async () => {
    conversation = conversationFixture([conversationMessageFixture({ kind: "step" })]);
    await openLeadPanel(answerCall);
    expect(shownText()).not.toContain("Hi Robin");

    lead = leadDetailsFixture({
      id: LEAD_ID,
      sequence: { ...RUNNING, isRunning: false, turn: null },
      status: "replied",
    });
    conversation = conversationFixture([
      ...conversation.messages,
      conversationMessageFixture({
        direction: "incoming",
        id: "theirs",
        kind: "answer",
        sentFrom: "robin@orbit.example",
        state: "received",
        text: "Tell me more",
      }),
    ]);
    await wait(time.THIRTY_SECONDS + ANSWERED_MS);

    expect(shownText()).toContain("Replied");
    expect(shownText()).not.toContain("In sequence");
    expect(shownText()).toMatch(/Email sent .*Hi Robin.*Robin replied .*Tell me more/u);
    expect(sequenceLink()).toContain(LEAD_ID);
  });

  it("shows what was sent when the sequence is over without an answer", async () => {
    conversation = conversationFixture([conversationMessageFixture({ kind: "step" })]);
    lead = leadDetailsFixture({
      id: LEAD_ID,
      sequence: { ...RUNNING, isRunning: false, turn: null },
      status: "contacted",
    });
    await openLeadPanel(answerCall);

    expect(shownText()).toMatch(/Email sent .*Hi Robin/u);
    expect(shownText()).not.toContain("There is no message for this lead.");
    expect(sequenceLink()).toContain(LEAD_ID);
  });

  it("shows an automatic reply while it goes on", async () => {
    conversation = conversationFixture([
      conversationMessageFixture({ kind: "step" }),
      conversationMessageFixture({
        direction: "incoming",
        id: "away",
        isAutomatic: true,
        kind: "answer",
        sentFrom: "robin@orbit.example",
        state: "received",
        text: "I am away",
      }),
    ]);
    await openLeadPanel(answerCall);

    expect(sectionNamed("Sequence")?.textContent).toMatch(/Automatic reply .*I am away/u);
  });

  it("says nothing of a sequence for a lead who never came into one", async () => {
    lead = leadDetailsFixture({ id: LEAD_ID, messages: [DRAFT], sequence: null });
    await openLeadPanel(answerCall);

    expect(shownText()).toContain(DRAFT.text);
    expect(sequenceLink()).toBeUndefined();
  });
});
