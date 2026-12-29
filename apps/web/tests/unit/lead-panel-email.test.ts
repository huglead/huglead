// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadDetailsDto,
  LeadMessageDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { NO_NEIGHBOURS } from "../../src/lib/lead-neighbours";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { buttonNamed, click, mount, unmountAll, wait } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";
import { ORGANIZATION } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const LEAD_ID = "5b0f2c1e-2f0f-4a7b-8f55-0c3f1f1a7d10";
const PRESS_ID = "0d3a9c0e-6c51-4f39-9d5f-7f4c6f0f9a01";
const EMAIL: LeadMessageDto = {
  channel: "email",
  sendTo: "robin@orbit.example",
  sent: false,
  subject: "Late payers",
  text: "Hi Robin",
};
const SENT: LeadConversationMessageDto = {
  canCheck: true,
  channel: "email",
  failure: null,
  pressId: PRESS_ID,
  sendTo: "robin@orbit.example",
  state: "sent",
  subject: "Late payers",
  text: "Hi Robin",
};
const ANSWERED_MS = 200;

type Answer = () => Promise<Response>;

let answerPress: Answer;
let conversation: LeadConversationDto;
let lead: LeadDetailsDto;
let presses: unknown[];
let requests: string[];
let sending: SendingDto;

function answerWith(data: unknown): Response {
  return Response.json({ data, success: true });
}

function refuse(status: number, message: string): Response {
  return Response.json({ message, success: false }, { status });
}

function mailbox(state: "connected" | "signed_out"): SendingDto {
  return {
    accounts: [{ id: PRESS_ID, isSlow: false, kind: "email", name: "ada@example.com", state }],
    status: "on",
  };
}

function shows(state: LeadConversationMessageDto["state"], email: Partial<typeof SENT> = {}) {
  conversation = { messages: [{ ...SENT, state, ...email }] };
}

async function sendIt(): Promise<Response> {
  shows("sent");
  lead = { ...lead, messages: [{ ...EMAIL, sent: true }], status: "contacted" };
  return answerWith(conversation);
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const path = pathname.replace(`/api/organizations/${ORGANIZATION_ID}`, "");
  requests.push(`${init?.method ?? "GET"} ${path.replace(LEAD_ID, "lead")}`);

  if (path.endsWith("/email/send")) {
    presses.push(JSON.parse(String(init?.body)));
    return answerPress();
  }

  if (path === "/sending") {
    return answerWith(sending);
  }

  return answerWith(/\/(?:conversation|check)$/u.test(path) ? conversation : lead);
};

function buttons(): string[] {
  const section = [...document.querySelectorAll("section")].find(({ textContent }) =>
    textContent.includes("Hi Robin"),
  );

  return [...(section?.querySelectorAll("button, a") ?? [])].map(({ textContent }) => textContent);
}

function shownText(): string {
  return document.body.textContent;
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

beforeEach(() => {
  vi.useFakeTimers();
  answerPress = sendIt;
  conversation = { messages: [] };
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [EMAIL] });
  presses = [];
  requests = [];
  sending = mailbox("connected");
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("sending an email from the lead", () => {
  it("sends what is shown, and makes the lead contacted without a reload", async () => {
    await openPanel();
    expect(buttons()).toEqual(["Send email", "Copy"]);

    const { promise, resolve } = Promise.withResolvers<Response>();
    answerPress = async () => promise;
    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(buttons()).toEqual(["Sending…", "Copy"]);
    expect(buttonNamed("Sending…").disabled).toBe(true);

    resolve(await sendIt());
    await wait(ANSWERED_MS);

    expect(presses).toEqual([
      {
        address: "robin@orbit.example",
        after: null,
        subject: "Late payers",
        text: "Hi Robin",
      },
    ]);
    expect(buttons()).toEqual(["Copy"]);
    expect(shownText()).toContain("Sent");
    expect(shownText()).toContain("Contacted");
    expect(shownText()).not.toContain("Not sent after all?");
    expect(document.activeElement?.tagName).toBe("SECTION");
  });

  it("sends one request for two quick presses", async () => {
    await openPanel();
    const button = buttonNamed("Send email");

    click(button);
    click(button);
    await wait(ANSWERED_MS);

    expect(presses).toHaveLength(1);
  });

  it("shows the new message, and sends nothing, when it changed", async () => {
    await openPanel();
    answerPress = async () => {
      lead = { ...lead, messages: [{ ...EMAIL, text: "Hi Robin, still late?" }] };
      return refuse(httpStatus.CONFLICT, errors.MESSAGE_CHANGED);
    };

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(shownText()).toContain("Hi Robin, still late?");
    expect(shownText()).toContain("The message changed. Check it and send again.");

    answerPress = sendIt;
    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(presses).toHaveLength(2);
    expect(presses[1]).toMatchObject({ text: "Hi Robin, still late?" });
    expect(shownText()).not.toContain("The message changed.");
  });

  it("says why nothing was sent, and can be tried again after that press", async () => {
    await openPanel();
    answerPress = async () => {
      shows("failed", { failure: "refused" });
      return answerWith(conversation);
    };

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(shownText()).toContain("Your mail provider refused this email.");
    expect(shownText()).toContain("Ready");

    answerPress = sendIt;
    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(presses[1]).toMatchObject({ after: PRESS_ID });
    expect(buttons()).toEqual(["Copy"]);
  });

  it("asks to log in again when the mailbox turned out to be signed out", async () => {
    await openPanel();
    answerPress = async () => {
      sending = mailbox("signed_out");
      shows("failed");
      return answerWith(conversation);
    };

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);

    expect(shownText()).toContain("Your mailbox is signed out.");
    expect(buttons()).toEqual(["Reconnect", "Copy"]);
  });

  it("offers no send button after the connection was cut, until it is found", async () => {
    await openPanel();
    answerPress = async () => {
      shows("unconfirmed");
      throw new TypeError("Failed to fetch");
    };

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(shownText()).toContain("Checking whether it was sent…");
    expect(buttons()).toEqual(["Copy"]);

    await sendIt();
    await wait(time.FIVE_SECONDS + ANSWERED_MS);
    expect(shownText()).not.toContain("Checking whether it was sent…");
    expect(shownText()).toContain("Contacted");
    expect(presses).toHaveLength(1);
  });

  it("can be pressed again when the first press never arrived", async () => {
    await openPanel();
    answerPress = async () => refuse(httpStatus.BAD_GATEWAY, "Bad gateway");

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);

    expect(shownText()).toContain("Sending isn't available right now.");
    expect(buttons()).toEqual(["Send email", "Copy"]);
  });
});

describe("an email nobody knows the result of", () => {
  it("can only be looked for again while the look-up fails", async () => {
    shows("unchecked");
    await openPanel();
    expect(buttons()).toEqual(["Check again", "Copy"]);

    shows("not_found");
    click(buttonNamed("Check again"));
    await wait(ANSWERED_MS);

    expect(requests).toContain("POST /leads/lead/messages/email/check");
    expect(presses).toEqual([]);
    expect(buttons()).toEqual(["Send again", "Copy", "Mark as sent"]);

    click(buttonNamed("Send again"));
    await wait(ANSWERED_MS);
    expect(presses).toMatchObject([{ after: PRESS_ID }]);
    expect(buttons()).toEqual(["Copy"]);
  });

  it("shows that the email bounced, without a way to send it", async () => {
    await sendIt();
    await openPanel();
    expect(buttons()).toEqual(["Copy"]);

    shows("bounced");
    lead = { ...lead, messages: [EMAIL], status: "ready" };
    await wait(time.THIRTY_SECONDS);

    expect(shownText()).toContain("This address doesn't work.");
    expect(shownText()).toContain("Ready");
    expect(buttons()).toEqual(["Copy"]);
  });
});

describe("a member who sends by hand", () => {
  it("has the buttons of today and one link to connect a mailbox", async () => {
    sending = { accounts: [], status: "on" };
    await openPanel();

    expect(buttons()).toEqual([
      "Copy",
      "Open email",
      "Mark as sent",
      "Connect email to send it from here",
    ]);
    expect(
      [...document.querySelectorAll("a")]
        .find(({ textContent }) => textContent.startsWith("Connect email"))
        ?.getAttribute("href"),
    ).toBe("/acme/settings/sending");
  });

  it("sees nothing of it without the feature, and asks for no conversation", async () => {
    sending = { status: "off" };
    await openPanel();

    expect(buttons()).toEqual(["Copy", "Open email", "Mark as sent"]);
    expect(requests).not.toContain("GET /leads/lead/conversation");
  });
});
