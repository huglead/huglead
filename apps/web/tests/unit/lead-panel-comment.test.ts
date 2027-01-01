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
import { buttonNamed, click, unmountAll, wait } from "../support/dom";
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

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const PRESS_ID = "0d3a9c0e-6c51-4f39-9d5f-7f4c6f0f9a01";
const POST = "https://www.linkedin.com/posts/robin_studio-activity-7312345678901234567-AbCd";
const REPLY: LeadMessageDto = {
  channel: "reply",
  sendTo: POST,
  sent: false,
  subject: null,
  text: "Same here, Robin.",
};
const ANSWERS_ELSEWHERE = "Answers to comments show on LinkedIn, not here.";

let answerPress: () => Promise<Response>;
let conversation: LeadConversationDto;
let lead: LeadDetailsDto;
let presses: unknown[];
let requests: string[];
let sending: SendingDto;

function shows(
  state: LeadConversationMessageDto["state"],
  failure: LeadConversationMessageDto["failure"] = null,
): void {
  const { sendTo, subject, text } = REPLY;
  conversation = conversationFixture([
    conversationMessageFixture({
      channel: "reply",
      failure,
      pressId: PRESS_ID,
      sendTo: sendTo ?? "",
      state,
      subject,
      text,
    }),
  ]);
}

async function postIt(): Promise<Response> {
  shows("sent");
  lead = { ...lead, messages: [{ ...REPLY, sent: true }], status: "contacted" };
  return answerWith(conversation);
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  requests.push(pathname);

  if (pathname.endsWith("/messages/reply/send")) {
    presses.push(JSON.parse(String(init?.body)));
    return answerPress();
  }

  if (pathname.endsWith("/sending")) {
    return answerWith(sending);
  }

  return answerWith(/\/(?:conversation|check)$/u.test(pathname) ? conversation : lead);
};

function buttons(): string[] {
  return buttonsAt(REPLY.text);
}

function openPostLink(): string | null | undefined {
  return [...document.querySelectorAll("a")]
    .find(({ textContent }) => textContent === "Open post")
    ?.getAttribute("href");
}

beforeEach(() => {
  vi.useFakeTimers();
  answerPress = postIt;
  conversation = conversationFixture([]);
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [REPLY] });
  presses = [];
  requests = [];
  sending = sendingFrom("linkedin", "connected");
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("posting a comment from the lead", () => {
  it("posts what is shown, and says where its answers show, without a reload", async () => {
    await openLeadPanel(answerCall);
    expect(buttons()).toEqual(["Post comment", "Copy"]);

    const { promise, resolve } = Promise.withResolvers<Response>();
    answerPress = async () => promise;
    click(buttonNamed("Post comment"));
    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);
    expect(buttons()).toEqual(["Posting…", "Copy"]);
    expect(buttonNamed("Posting…").disabled).toBe(true);

    resolve(await postIt());
    await wait(ANSWERED_MS);

    expect(presses).toEqual([{ address: POST, after: null, text: REPLY.text }]);
    expect(buttons()).toEqual(["Copy", "Open post"]);
    expect(openPostLink()).toBe(POST);
    expect(shownText()).toContain(ANSWERS_ELSEWHERE);
    expect(shownText()).toContain("Contacted");
    expect(shownText()).not.toContain("Not sent after all?");

    requests = [];
    await wait(time.ONE_MINUTE);
    expect(requests.filter((path) => path.endsWith("/conversation"))).toEqual([]);
  });

  it.each([
    ["comments_closed", "Comments are closed on this post."],
    ["post_gone", "This post is gone."],
  ] as const)("brings today's buttons back when it is %s", async (failure, line) => {
    await openLeadPanel(answerCall);
    answerPress = async () => {
      shows("failed", failure);
      return answerWith(conversation);
    };

    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);

    expect(shownText()).toContain(line);
    expect(shownText()).toContain("Ready");
    expect(buttons()).toEqual(["Copy", "Open post", "Mark as sent"]);
  });

  it("shows the new message, and posts nothing, when it changed", async () => {
    await openLeadPanel(answerCall);
    answerPress = async () => {
      lead = { ...lead, messages: [{ ...REPLY, text: "Same here, Robin. Still?" }] };
      return refuse(httpStatus.CONFLICT, errors.MESSAGE_CHANGED);
    };

    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);

    expect(shownText()).toContain("Same here, Robin. Still?");
    expect(shownText()).toContain("The message changed. Check it and post again.");
    expect(buttons()).toEqual(["Post comment", "Copy"]);
  });

  it("asks to log in again when LinkedIn turned out to be signed out", async () => {
    await openLeadPanel(answerCall);
    answerPress = async () => {
      sending = sendingFrom("linkedin", "signed_out");
      shows("failed");
      return answerWith(conversation);
    };

    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);

    expect(shownText()).toContain("Your LinkedIn is signed out.");
    expect(shownText()).toContain(REPLY.text);
    expect(buttons()).toEqual(["Reconnect", "Copy"]);
  });

  it("looks under the post before it can be pressed again after the connection was cut", async () => {
    await openLeadPanel(answerCall);
    answerPress = async () => {
      shows("unconfirmed");
      throw new TypeError("Failed to fetch");
    };

    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);
    expect(shownText()).toContain("Checking whether it was sent…");
    expect(buttons()).toEqual(["Copy", "Open post"]);

    shows("unchecked");
    await wait(time.FIVE_SECONDS + ANSWERED_MS);
    expect(buttons()).toEqual(["Check again", "Copy", "Open post", "Mark as sent"]);

    shows("not_found");
    click(buttonNamed("Check again"));
    await wait(ANSWERED_MS);
    expect(requests.some((path) => path.endsWith("/messages/reply/check"))).toBe(true);
    expect(buttons()).toEqual(["Post again", "Copy", "Open post", "Mark as sent"]);
    expect(presses).toHaveLength(1);
  });
});

describe("a member who comments by hand", () => {
  it("is asked to connect LinkedIn when they press, and posts nothing", async () => {
    sending = sendingFrom("email", "connected");
    await openLeadPanel(answerCall);
    expect(buttons()).toEqual(["Post comment", "Copy", "Mark as sent"]);
    expect(emailRows()).toEqual([]);

    click(buttonNamed("Post comment"));
    await wait(ANSWERED_MS);

    expect(connectPopup("LinkedIn")?.textContent).toBe(
      "Your LinkedIn isn't connectedConnect it to send from Huglead.Connect LinkedIn",
    );
    expect(document.activeElement?.getAttribute("href")).toBe("/acme/settings/sending");
    expect(presses).toEqual([]);
  });

  it("has only the buttons of today for a reply on another site", async () => {
    lead = { ...lead, messages: [{ ...REPLY, sendTo: "https://x.com/robin/status/73" }] };
    await openLeadPanel(answerCall);

    expect(buttons()).toEqual(["Copy", "Open post", "Mark as sent"]);
  });
});
