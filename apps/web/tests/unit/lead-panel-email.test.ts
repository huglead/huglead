// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadDetailsDto,
  LeadMessageDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationFixture, conversationMessageFixture } from "../support/conversation-fixture";
import { buttonNamed, click, clickWithMouse, press, unmountAll, wait } from "../support/dom";
import {
  ANSWERED_MS,
  answerWith,
  buttonsAt,
  connectPopup,
  emailRows,
  LEAD_ID,
  openLeadPanel,
  refuse,
  sendingFrom,
  shownText,
} from "../support/lead-panel";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const PRESS_ID = "0d3a9c0e-6c51-4f39-9d5f-7f4c6f0f9a01";
const EMAIL: LeadMessageDto = {
  channel: "email",
  sendTo: "robin@orbit.example",
  sent: false,
  subject: "Late payers",
  text: "Hi Robin",
};
const SENT = conversationMessageFixture({ pressId: PRESS_ID });

type Answer = () => Promise<Response>;

let answerPress: Answer;
let conversation: LeadConversationDto;
let lead: LeadDetailsDto;
let marked: unknown[];
let presses: unknown[];
let requests: string[];
let sending: SendingDto;

function shows(state: LeadConversationMessageDto["state"], email: Partial<typeof SENT> = {}) {
  conversation = conversationFixture([{ ...SENT, state, ...email }]);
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

  if (path.endsWith("/answers/mark-sent")) {
    marked.push(JSON.parse(String(init?.body)));
    shows("sent");
  }

  if (path.endsWith("/email/send")) {
    presses.push(JSON.parse(String(init?.body)));
    return answerPress();
  }

  if (path === "/sending") {
    return answerWith(sending);
  }

  return answerWith(/\/(?:conversation|check|mark-sent)$/u.test(path) ? conversation : lead);
};

function buttons(): string[] {
  return buttonsAt("Hi Robin");
}

async function openPanel(): Promise<void> {
  await openLeadPanel(answerCall);
}

beforeEach(() => {
  vi.useFakeTimers();
  answerPress = sendIt;
  conversation = conversationFixture([]);
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [EMAIL] });
  marked = [];
  presses = [];
  requests = [];
  sending = sendingFrom("email", "connected");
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
    expect(document.querySelector("textarea, [role=log]")).toBeNull();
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
      sending = sendingFrom("email", "signed_out");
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
  it("can be looked for again, or marked as sent, while the look-up fails", async () => {
    shows("unchecked");
    await openPanel();
    expect(buttons()).toEqual(["Check again", "Copy", "Mark as sent"]);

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

  it("can be marked as sent also when the lead isn't ready any more", async () => {
    lead = { ...lead, status: "replied" };
    shows("unchecked");
    await openPanel();
    expect(buttons()).toEqual(["Check again", "Copy", "Mark as sent"]);

    click(buttonNamed("Mark as sent"));
    await wait(ANSWERED_MS);

    expect(marked).toEqual([{ pressId: PRESS_ID }]);
    expect(presses).toEqual([]);
    expect(buttons()).toEqual(["Copy"]);
    expect(shownText()).toContain("Sent");
  });

  it("shows that the email bounced, without a way to send it", async () => {
    await sendIt();
    await openPanel();
    expect(buttons()).toEqual(["Copy"]);

    shows("bounced", { failure: "wrong_address" });
    lead = { ...lead, messages: [EMAIL], status: "ready" };
    await wait(time.THIRTY_SECONDS);

    expect(shownText()).toContain("This address doesn't work.");
    expect(shownText()).toContain("Ready");
    expect(buttons()).toEqual(["Copy"]);
  });
});

describe("an email in the panel", () => {
  it("shows who it is from, who it goes to and its subject, above the text", async () => {
    await openPanel();

    expect(emailRows()).toEqual([
      "New email",
      "From: Ada Lovelace",
      "To: Robin Orbit robin@orbit.example",
      "Subject: Late payers",
    ]);
  });

  it("leaves out what isn't known", async () => {
    sending = sendingFrom("email", "signed_out");
    lead = { ...lead, messages: [{ ...EMAIL, sendTo: null, subject: null }] };
    await openPanel();

    expect(emailRows()).toEqual(["New email"]);
    expect(shownText()).toContain("Hi Robin");
  });

  it("reads as sent once it was, with the address it went to", async () => {
    shows("sent");
    lead = {
      ...lead,
      messages: [{ ...EMAIL, sendTo: "new@orbit.example", sent: true }],
      status: "contacted",
    };
    await openPanel();

    expect(emailRows()).toEqual([
      "Sent email",
      "To: Robin Orbit robin@orbit.example",
      "Subject: Late payers",
    ]);
  });
});

describe("a member without a connected mailbox", () => {
  beforeEach(() => {
    sending = { accepted: [], accounts: [], status: "on" };
  });

  it("is asked to connect one, however often they press, and sends nothing", async () => {
    await openPanel();
    expect(buttons()).toEqual(["Send email", "Copy", "Mark as sent"]);
    expect(connectPopup("email")).toBeNull();
    requests = [];

    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(connectPopup("email")?.textContent).toBe(
      "Your email isn't connectedConnect it to send emails from Huglead.Connect email",
    );
    expect(document.activeElement?.textContent).toBe("Connect email");
    expect(document.activeElement?.getAttribute("href")).toBe("/acme/settings/sending");

    click(buttonNamed("Send email"));
    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(requests).toEqual([]);
    expect(shownText()).toContain("Ready");
  });

  it.each<[string, () => Promise<void> | void]>([
    ["Escape", () => press("Escape")],
    ["its close button", () => click(buttonNamed("Close", connectPopup("email") ?? undefined))],
    [
      "a click on the message",
      async () => {
        const [text] = [...document.querySelectorAll<HTMLElement>("section div")].filter(
          ({ textContent }) => textContent === EMAIL.text,
        );
        await clickWithMouse(text ?? document.body);
      },
    ],
  ])("closes that with %s, and is back at the send button", async (_how, dismiss) => {
    await openPanel();
    click(buttonNamed("Send email"));
    await wait(ANSWERED_MS);
    expect(connectPopup("email")).not.toBeNull();

    await dismiss();
    await wait(ANSWERED_MS);

    expect(connectPopup("email")).toBeNull();
    expect(document.activeElement).toBe(buttonNamed("Send email"));
    expect(presses).toEqual([]);
  });
});

describe("a member who sends by hand", () => {
  it("sees nothing of it without the feature, and asks for no conversation", async () => {
    sending = { status: "off" };
    await openPanel();

    expect(buttons()).toEqual(["Copy", "Open email", "Mark as sent"]);
    expect(requests).not.toContain("GET /leads/lead/conversation");
  });
});
