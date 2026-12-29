// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadDetailsDto,
  LeadMessageDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { AnswerLeadBodySchema } from "@huglead/shared/validators";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { NO_NEIGHBOURS } from "../../src/lib/lead-neighbours";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { conversationFixture, conversationMessageFixture } from "../support/conversation-fixture";
import { buttonNamed, click, mount, typeInto, unmountAll, wait } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";
import { ORGANIZATION } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const LEAD_ID = "5b0f2c1e-2f0f-4a7b-8f55-0c3f1f1a7d10";
const LEAD = "robin@orbit.example";
const ANSWERED_MS = 200;
const EMAIL: LeadMessageDto = {
  channel: "email",
  sendTo: LEAD,
  sent: true,
  subject: "Late payers",
  text: "Hi Robin",
};
const DIRECT: LeadMessageDto = {
  channel: "direct",
  sendTo: "https://linkedin.com/in/robin",
  sent: false,
  subject: null,
  text: "Hi there",
};
const FIRST = conversationMessageFixture();
const THEIRS = conversationMessageFixture({
  canCheck: false,
  direction: "incoming",
  id: "2f6a3f0e-6a41-4b52-9df5-1de2c0a94c11",
  kind: "answer",
  sentFrom: LEAD,
  state: "received",
  text: "Tell me more",
});

let answerPress: () => Promise<Response>;
let conversation: LeadConversationDto;
let lead: LeadDetailsDto;
let presses: unknown[];
let sending: SendingDto;

function answerWith(data: unknown): Response {
  return Response.json({ data, success: true });
}

function mailbox(state: "connected" | "signed_out"): SendingDto {
  return {
    accounts: [{ id: LEAD_ID, isSlow: false, kind: "email", name: "ada@example.com", state }],
    status: "on",
  };
}

function says(...messages: LeadConversationMessageDto[]): void {
  conversation = conversationFixture(
    [FIRST, THEIRS, ...messages],
    [{ by: "caller", channel: "email", sendTo: LEAD }],
  );
}

function pressedText(): string {
  return AnswerLeadBodySchema.parse(presses.at(-1)).text;
}

function attempt(change: Partial<LeadConversationMessageDto>): LeadConversationMessageDto {
  return conversationMessageFixture({
    id: "9c4bfc5e-8b57-4f6f-8f0d-5a0e6b3a7d21",
    kind: "answer",
    text: pressedText(),
    ...change,
  });
}

async function sendIt(): Promise<Response> {
  says(attempt({ state: "sent" }));
  return answerWith(conversation);
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);

  if (pathname.endsWith("/conversation/answers")) {
    presses.push(JSON.parse(String(init?.body)));
    return answerPress();
  }

  if (pathname.endsWith("/sending")) {
    return answerWith(sending);
  }

  return answerWith(/\/(?:conversation|check)$/u.test(pathname) ? conversation : lead);
};

function box(): HTMLTextAreaElement {
  const found = document.querySelector("textarea");

  if (found === null) {
    throw new Error("No box to answer in");
  }

  return found;
}

function shownText(): string {
  return document.body.textContent;
}

function buttons(): string[] {
  const section = [...document.querySelectorAll("section")].find(({ textContent }) =>
    textContent.includes("Hi Robin"),
  );

  return [...(section?.querySelectorAll("button") ?? [])].map(({ textContent }) => textContent);
}

function openTabName(): string | undefined {
  return document.querySelector("[role=tab][aria-selected=true]")?.textContent;
}

async function openPanel(): Promise<void> {
  const panel = createElement(LeadPanel, {
    leadId: LEAD_ID,
    neighbours: NO_NEIGHBOURS,
    onChanged: vi.fn(),
    onClose: vi.fn(),
    onPickStatus: vi.fn(),
    onStep: vi.fn(),
    organizationId: ORGANIZATION_ID,
    showsCampaign: false,
    summary: undefined,
  });
  const client = new QueryClient({ defaultOptions: { mutations: { networkMode: "always" } } });
  mount(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ApiClientProvider, {
        children: createElement(ActiveOrganizationProvider, {
          children: panel,
          organization: ORGANIZATION,
        }),
        fetch: answerCall,
      }),
    ),
  );
  await wait(3 * time.ONE_SECOND);
}

async function reply(text: string): Promise<void> {
  typeInto(box(), text);
  click(buttonNamed("Send reply"));
  await wait(ANSWERED_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  answerPress = sendIt;
  says();
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [EMAIL], status: "replied" });
  presses = [];
  sending = mailbox("connected");
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("an answer from the lead", () => {
  it("shows in the open panel, with the new status, without a reload", async () => {
    conversation = conversationFixture([FIRST]);
    lead = { ...lead, status: "contacted" };
    await openPanel();
    expect(shownText()).toContain("Contacted");
    expect(document.querySelector("textarea")).toBeNull();

    says();
    lead = { ...lead, status: "replied" };
    await wait(time.THIRTY_SECONDS + ANSWERED_MS);

    expect(shownText()).toMatch(/Robin replied .*Tell me more/u);
    expect(shownText()).toContain("Replied");
    expect(buttons()).toEqual(["Copy", "Send reply"]);
    expect(buttonNamed("Send reply").disabled).toBe(true);
  });

  it("is plain text, whatever it holds", async () => {
    const text = '<img src="https://track.example/p.gif" onerror="alert(1)"> https://evil.example';
    conversation = conversationFixture([FIRST, { ...THEIRS, text }]);
    await openPanel();

    const log = document.querySelector("[role=log]");
    expect(log?.textContent).toContain(text);
    expect(log?.querySelectorAll("img, a, iframe, script, style, link")).toHaveLength(0);
  });

  it("can be read when the lead has no email to send any more", async () => {
    lead = { ...lead, messages: [DIRECT] };
    await openPanel();

    expect(shownText()).toContain("Tell me more");
    expect(box().value).toBe("");
  });

  it("opens the tab they answered on, until the member picks another", async () => {
    conversation = conversationFixture([FIRST]);
    lead = { ...lead, messages: [DIRECT, EMAIL] };
    await openPanel();
    expect(openTabName()).toBe("Direct message");

    says();
    await wait(time.THIRTY_SECONDS + ANSWERED_MS);
    expect(openTabName()).toBe("Email");
    expect(shownText()).toContain("Tell me more");

    click(buttonNamed("Direct message"));
    says({ ...THEIRS, id: "4d1f6a53-3a0c-4a55-8a5e-6f0a2f1f7b32", text: "Hello?" });
    await wait(time.THIRTY_SECONDS + ANSWERED_MS);
    expect(openTabName()).toBe("Direct message");
  });

  it("can only be read by a teammate", async () => {
    conversation = conversationFixture(
      [FIRST, THEIRS],
      [{ by: "teammate", channel: "email", name: "Noor Example" }],
    );
    await openPanel();

    expect(shownText()).toContain("Tell me more");
    expect(shownText()).toContain("Noor Example is talking to this lead.");
    expect(document.querySelector("textarea")).toBeNull();
    expect(buttons()).toEqual(["Copy"]);
  });
});

describe("answering from the panel", () => {
  it("sends what was typed once, and shows it below what they wrote", async () => {
    await openPanel();
    const { promise, resolve } = Promise.withResolvers<Response>();
    answerPress = async () => promise;

    typeInto(box(), "Sure, Thursday? ");
    const button = buttonNamed("Send reply");
    click(button);
    click(button);
    await wait(ANSWERED_MS);
    expect(buttonNamed("Sending…").disabled).toBe(true);
    expect(box()).toMatchObject({ readOnly: true, value: "Sure, Thursday? " });

    resolve(await sendIt());
    await wait(ANSWERED_MS);

    expect(presses).toEqual([{ lastMessageId: THEIRS.id, text: "Sure, Thursday?" }]);
    expect(shownText()).toMatch(/Tell me more.*You replied .*Sure, Thursday\?/u);
    expect(box()).toMatchObject({ readOnly: false, value: "" });
    expect(document.activeElement?.tagName).toBe("SECTION");
  });

  it("keeps the words that weren't sent, says why, and sends them on the next press", async () => {
    await openPanel();
    answerPress = async () => {
      says(attempt({ failure: "refused", state: "failed" }));
      return answerWith(conversation);
    };

    await reply("Sure");
    expect(shownText()).toContain("Your mail provider refused this email.");
    expect(box().value).toBe("Sure");

    answerPress = sendIt;
    click(buttonNamed("Send reply"));
    await wait(ANSWERED_MS);
    expect(presses).toHaveLength(2);
    expect(box().value).toBe("");
  });

  it("checks before anything can be sent again after the connection was cut", async () => {
    await openPanel();
    answerPress = async () => {
      says(attempt({ state: "unconfirmed" }));
      throw new TypeError("Failed to fetch");
    };

    await reply("Sure");
    expect(shownText()).toContain("Checking whether it was sent…");
    expect(box()).toMatchObject({ readOnly: true, value: "Sure" });
    expect(buttons()).toEqual(["Copy"]);

    says(attempt({ state: "unchecked" }));
    await wait(time.FIVE_SECONDS + ANSWERED_MS);
    says(attempt({ state: "sent" }));
    click(buttonNamed("Check again"));
    await wait(ANSWERED_MS);

    expect(presses).toHaveLength(1);
    expect(shownText()).toContain("You replied");
    expect(box().value).toBe("");
  });

  it("keeps the words when the request never arrived, until they are typed anew", async () => {
    await openPanel();
    answerPress = async () => Response.json({}, { status: httpStatus.BAD_GATEWAY });

    await reply("Sure");
    expect(shownText()).toContain("Sending isn't available right now.");
    expect(box().value).toBe("Sure");

    typeInto(box(), "Sure!");
    await wait(ANSWERED_MS);
    expect(shownText()).not.toContain("Sending isn't available right now.");
  });

  it("shows whose conversation it became when the api refuses", async () => {
    await openPanel();
    answerPress = async () => {
      conversation = conversationFixture(
        [FIRST, THEIRS],
        [{ by: "teammate", channel: "email", name: "Noor Example" }],
      );
      return Response.json(
        { message: errors.FORBIDDEN, success: false },
        { status: httpStatus.FORBIDDEN },
      );
    };

    await reply("Sure");

    expect(shownText()).toContain("Noor Example is talking to this lead.");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("keeps the words and offers to log in again when the mailbox was signed out", async () => {
    await openPanel();
    answerPress = async () => {
      sending = mailbox("signed_out");
      says(attempt({ state: "failed" }));
      return answerWith(conversation);
    };

    await reply("Sure");

    expect(shownText()).toContain("Your mailbox is signed out.");
    expect(buttons()).toEqual(["Copy", "Reconnect"]);
    expect(box().value).toBe("Sure");
  });
});
