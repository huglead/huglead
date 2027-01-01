// @vitest-environment happy-dom
import { httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadDetailsDto,
  LeadMessageDto,
  SendingDto,
} from "@huglead/shared/dtos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getQueryClient } from "../../src/lib/react-query";
import { conversationFixture, conversationMessageFixture } from "../support/conversation-fixture";
import { buttonNamed, click, typeInto, unmountAll, wait } from "../support/dom";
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

const PROFILE = "https://linkedin.com/in/odalys";
const REQUEST_ID = "5c8b43d1-51c2-4f7e-b3a7-0f7c1f0d2a01";
const DIRECT: LeadMessageDto = {
  channel: "direct",
  sendTo: PROFILE,
  sent: false,
  subject: null,
  text: "Hi Odalys",
};
const EMAIL: LeadMessageDto = {
  channel: "email",
  sendTo: "odalys@orbit.example",
  sent: false,
  subject: "Hours",
  text: "Hello by email",
};
const MESSAGE = conversationMessageFixture({
  channel: "direct",
  id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c11",
  sendTo: PROFILE,
  subject: null,
  text: DIRECT.text,
});
const REQUEST: LeadConversationMessageDto = {
  ...MESSAGE,
  id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c12",
  kind: "request",
  pressId: REQUEST_ID,
  text: "",
};
const THEIRS: LeadConversationMessageDto = {
  ...MESSAGE,
  canCheck: false,
  direction: "incoming",
  id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c13",
  kind: "answer",
  sentFrom: PROFILE,
  state: "received",
  text: "Sure, show me",
};

const MAILED = conversationMessageFixture({ sendTo: EMAIL.sendTo ?? "", text: EMAIL.text });
const THEIR_MAIL: LeadConversationMessageDto = {
  ...MAILED,
  canCheck: false,
  direction: "incoming",
  id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c15",
  kind: "answer",
  sentFrom: EMAIL.sendTo,
  state: "received",
  text: "Write to me here",
};
const BOTH_CONNECTED: SendingDto = {
  accepted: [],
  accounts: (["email", "linkedin"] as const).map((kind) => ({
    id: LEAD_ID,
    isSlow: false,
    kind,
    name: null,
    state: "connected",
  })),
  status: "on",
};

type Relation = NonNullable<LeadConversationDto["connection"]>["relation"];
type Answer = (body: unknown) => Promise<Response>;

let answerPress: Answer;
let conversation: LeadConversationDto;
let failsToLook: boolean;
let found: LeadConversationDto;
let lead: LeadDetailsDto;
let presses: Array<[path: string, body: unknown]>;
let requests: string[];
let sending: SendingDto;

function knownAs(
  relation: Relation,
  messages: LeadConversationMessageDto[] = [],
  isAccepted = false,
): LeadConversationDto {
  return conversationFixture(messages, [], { address: PROFILE, isAccepted, relation });
}

async function becomes(next: LeadConversationDto): Promise<Response> {
  conversation = next;
  return answerWith(next);
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const path = pathname
    .replace(`/api/organizations/${ORGANIZATION_ID}`, "")
    .replace(`/leads/${LEAD_ID}`, "");
  requests.push(path);

  if (/\/(?:send|connection-request|answers|mark-sent)$/u.test(path)) {
    const body: unknown = JSON.parse(String(init?.body));
    presses.push([path, body]);
    return answerPress(body);
  }

  if (path === "/sending") {
    return answerWith(sending);
  }

  if (path === "/linkedin") {
    return failsToLook ? refuse(httpStatus.SERVICE_UNAVAILABLE, "Try again later") : becomes(found);
  }

  return answerWith(path === "/conversation" ? conversation : lead);
};

function buttons(): string[] {
  return buttonsAt(DIRECT.text);
}

async function openPanel(): Promise<void> {
  await openLeadPanel(answerCall);
}

async function press(label: string): Promise<void> {
  click(buttonNamed(label));
  await wait(ANSWERED_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  conversation = conversationFixture([]);
  failsToLook = false;
  found = knownAs("connected");
  lead = leadDetailsFixture({ id: LEAD_ID, messages: [DIRECT], name: "Odalys Renner" });
  presses = [];
  requests = [];
  sending = sendingFrom("linkedin", "connected");
});

afterEach(() => {
  unmountAll();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("a stranger on LinkedIn, from the lead", () => {
  it("is asked once, accepts, and then gets the message", async () => {
    found = knownAs("stranger");
    await openPanel();
    expect(shownText()).not.toContain("You aren't connected yet.");
    expect(buttons()).toEqual(["Send connection request", "Copy"]);

    const { promise, resolve } = Promise.withResolvers<Response>();
    answerPress = async () => promise;
    click(buttonNamed("Send connection request"));
    click(buttonNamed("Send connection request"));
    await wait(ANSWERED_MS);
    expect(buttons()).toEqual(["Sending…", "Copy"]);

    resolve(await becomes(knownAs("requested", [REQUEST])));
    await wait(ANSWERED_MS);
    expect(presses).toEqual([["/connection-request", { address: PROFILE, after: null }]]);
    expect(buttons()).toEqual(["Copy", "Open profile"]);
    expect(shownText()).toContain("Request sent");
    expect(shownText()).toContain("Ready");

    conversation = knownAs("connected", [REQUEST], true);
    await wait(time.THIRTY_SECONDS + ANSWERED_MS);
    expect(shownText()).toContain("Odalys accepted your request");
    expect(buttons()).toEqual(["Send message", "Copy"]);

    answerPress = async () => {
      lead = { ...lead, messages: [{ ...DIRECT, sent: true }], status: "contacted" };
      return becomes(knownAs("connected", [REQUEST, MESSAGE], true));
    };
    await press("Send message");
    expect(presses[1]).toEqual([
      "/messages/direct/send",
      { address: PROFILE, after: null, text: "Hi Odalys" },
    ]);
    expect(buttons()).toEqual(["Copy", "Open profile"]);
    expect(shownText()).toContain("Contacted");
    expect(shownText()).not.toContain("accepted your request");
    expect(shownText()).not.toContain("Not sent after all?");
    expect(document.querySelector("textarea, [role=log]")).toBeNull();
  });

  it("isn't asked before the member connected LinkedIn, only the member is", async () => {
    sending = sendingFrom("linkedin", "not_connected");
    await openPanel();
    expect(buttons()).toEqual(["Send connection request", "Copy", "Mark as sent"]);
    expect(emailRows()).toEqual([]);

    await press("Send connection request");

    expect(connectPopup("LinkedIn")?.textContent).toBe(
      "Your LinkedIn isn't connectedConnect it to send from Huglead.Connect LinkedIn",
    );
    expect(document.activeElement?.getAttribute("href")).toBe("/acme/settings/sending");
    expect(presses).toEqual([]);
    expect(requests).not.toContain("/linkedin");
  });

  it("isn't asked again while the connection was cut", async () => {
    found = knownAs("stranger");
    await openPanel();
    answerPress = async () => {
      conversation = knownAs("stranger", [{ ...REQUEST, state: "unconfirmed" }]);
      throw new TypeError("Failed to fetch");
    };

    await press("Send connection request");

    expect(shownText()).toContain("Checking whether it was sent…");
    expect(buttons()).toEqual(["Copy", "Open profile"]);
  });
});

describe("asking LinkedIn about a lead", () => {
  it("happens once for an open direct message, which can't be sent meanwhile", async () => {
    await openPanel();

    expect(requests.filter((path) => path === "/linkedin")).toHaveLength(1);
    expect(buttons()).toEqual(["Send message", "Copy"]);
    await wait(time.THIRTY_SECONDS);
    expect(requests.filter((path) => path === "/linkedin")).toHaveLength(1);
  });

  it("waits until the direct message is opened", async () => {
    lead = { ...lead, messages: [EMAIL, DIRECT] };
    sending = BOTH_CONNECTED;
    await openPanel();
    expect(buttonsAt(EMAIL.text)).toContain("Send email");
    expect(requests).not.toContain("/linkedin");

    await press("Direct message");
    expect(requests).toContain("/linkedin");
  });

  it("leaves the check to the press when it fails", async () => {
    const answers: typeof fetch = async (input, init) =>
      String(input instanceof Request ? input.url : input).endsWith("/linkedin")
        ? Response.json({ success: false }, { status: httpStatus.BAD_GATEWAY })
        : answerCall(input, init);
    await openLeadPanel(answers);

    expect(buttons()).toEqual(["Send message", "Copy"]);
  });

  it("happens for no other site, where today's buttons stay", async () => {
    lead = { ...lead, messages: [{ ...DIRECT, sendTo: "https://x.com/odalys" }] };
    await openPanel();

    expect(requests).not.toContain("/linkedin");
    expect(buttons()).toEqual(["Copy", "Open profile", "Mark as sent"]);
  });
});

describe("a lead who asked the member to connect", () => {
  const ASKED = "They asked to connect. Accept it on LinkedIn first.";

  function looks(): number {
    return requests.filter((path) => path === "/linkedin").length;
  }

  async function returnTo(...events: Array<"focus" | "visibilitychange">): Promise<void> {
    events.forEach((event) => window.dispatchEvent(new Event(event)));
    await wait(ANSWERED_MS);
  }

  async function comeBackToTab(): Promise<void> {
    await wait(time.THIRTY_SECONDS);
    await returnTo("visibilitychange", "focus");
  }

  async function openInApp(): Promise<void> {
    await openLeadPanel(answerCall, { client: getQueryClient() });
  }

  afterEach(() => {
    getQueryClient().clear();
    vi.restoreAllMocks();
  });

  it("is looked at once more fifteen seconds later while the panel is still open", async () => {
    found = knownAs("asked");
    await openInApp();
    expect(looks()).toBe(1);

    await wait(time.FIFTEEN_SECONDS);
    expect(looks()).toBe(2);
    await wait(time.THIRTY_MINUTES);
    expect(looks()).toBe(2);
  });

  it.each([
    ["is closed", unmountAll],
    ["is hidden", () => vi.spyOn(document, "hidden", "get").mockReturnValue(true)],
  ])("isn't looked at while the panel %s", async (_how, leave) => {
    found = knownAs("asked");
    await openInApp();
    leave();

    await wait(time.THIRTY_SECONDS);
    expect(looks()).toBe(1);
  });

  it("can be written to soon after the member accepted and came right back", async () => {
    found = knownAs("asked");
    await openInApp();
    await comeBackToTab();
    expect(looks()).toBe(3);

    found = knownAs("connected");
    await wait(time.FIVE_SECONDS);
    await returnTo("visibilitychange", "focus");
    expect(looks()).toBe(3);
    expect(shownText()).toContain(ASKED);

    await wait(time.TEN_SECONDS);
    expect(looks()).toBe(4);
    expect(shownText()).not.toContain(ASKED);
    expect(buttons()).toEqual(["Send message", "Copy"]);
  });

  it("can be written to once the member accepted and is back in the tab", async () => {
    found = knownAs("asked");
    await openInApp();
    await comeBackToTab();
    expect(looks()).toBe(3);
    expect(shownText()).toContain(ASKED);

    found = knownAs("connected");
    await comeBackToTab();
    expect(shownText()).not.toContain(ASKED);
    expect(buttons()).toEqual(["Send message", "Copy"]);

    await comeBackToTab();
    expect(looks()).toBe(4);
  });

  it("can be written to once the member accepted in a window beside this one", async () => {
    found = knownAs("asked");
    await openInApp();
    await wait(time.THIRTY_SECONDS);

    found = knownAs("connected");
    await returnTo("focus");
    expect(shownText()).not.toContain(ASKED);
    expect(buttons()).toEqual(["Send message", "Copy"]);
    expect(looks()).toBe(3);
  });

  it("is looked at once for one return, also when that look fails", async () => {
    found = knownAs("asked");
    await openInApp();
    failsToLook = true;

    await comeBackToTab();
    expect(looks()).toBe(3);
    expect(shownText()).toContain(ASKED);

    await comeBackToTab();
    expect(looks()).toBe(4);
  });

  it("is looked at again also when a press found out that they asked", async () => {
    found = knownAs(null);
    await openInApp();
    answerPress = async () => becomes(knownAs("asked", [{ ...MESSAGE, state: "failed" }]));
    await press("Send message");
    expect(shownText()).toContain(ASKED);

    found = knownAs("connected", [{ ...MESSAGE, state: "failed" }]);
    await comeBackToTab();
    expect(shownText()).not.toContain(ASKED);
    expect(buttons()).toContain("Send message");
  });

  it("is looked at once when the gap after such a press ends, for a member right back", async () => {
    const failed: LeadConversationMessageDto = { ...MESSAGE, state: "failed" };
    found = knownAs(null);
    await openInApp();
    await wait(time.THIRTY_SECONDS);
    found = knownAs("asked", [failed]);
    answerPress = async () => becomes(found);
    await press("Send message");

    await wait(time.FIVE_SECONDS);
    await returnTo("visibilitychange", "focus");
    expect(looks()).toBe(1);
    expect(shownText()).toContain(ASKED);

    found = knownAs("connected", [failed]);
    await wait(time.TEN_SECONDS);
    expect(looks()).toBe(2);
    expect(shownText()).not.toContain(ASKED);
    expect(buttons()).toContain("Send message");
  });
});

describe("a conversation on LinkedIn, from the lead", () => {
  it("shows what they wrote after they accepted, and answers it", async () => {
    lead = { ...lead, status: "replied" };
    conversation = {
      ...knownAs("connected", [REQUEST, THEIRS], true),
      answering: [{ by: "caller", channel: "direct", sendTo: PROFILE }],
    };
    await openPanel();
    expect(shownText()).toMatch(/Odalys replied .*Sure, show me/u);
    expect(shownText()).not.toContain("Send message");
    expect(requests).not.toContain("/linkedin");

    answerPress = async () => becomes(conversation);
    const box = document.querySelector("textarea");
    expect(box).not.toBeNull();

    if (box !== null) {
      typeInto(box, "Here it is");
    }

    await press("Send reply");
    expect(presses).toEqual([
      ["/conversation/answers", { lastMessageId: THEIRS.id, sentBefore: 0, text: "Here it is" }],
    ]);
  });

  it("still shows it when the message itself is gone, and lets a lost answer be marked", async () => {
    const lost: LeadConversationMessageDto = {
      ...MESSAGE,
      id: "7a1c2f64-59f5-4d0c-a2c6-4d0f2b8a9c14",
      kind: "answer",
      state: "unchecked",
      text: "Here it is",
    };
    const answering: LeadConversationDto["answering"] = [
      { by: "caller", channel: "direct", sendTo: PROFILE },
    ];
    lead = { ...lead, messages: [EMAIL], status: "replied" };
    conversation = { ...knownAs("connected", [MESSAGE, THEIRS, lost]), answering };
    await openPanel();
    expect(shownText()).toContain("We couldn't check your LinkedIn messages.");
    expect(document.querySelector("textarea")).toMatchObject({ readOnly: true });

    answerPress = async () =>
      becomes({
        ...knownAs("connected", [MESSAGE, THEIRS, { ...lost, state: "sent" }]),
        answering,
      });
    await press("Mark as sent");

    expect(presses).toEqual([["/conversation/answers/mark-sent", { pressId: lost.pressId }]]);
    expect(document.querySelector("textarea")).toMatchObject({ readOnly: false, value: "" });
    expect(shownText()).toContain("You replied");
  });
});

describe("a lead who answered by email and on LinkedIn", () => {
  function box(): HTMLTextAreaElement {
    const [found, ...others] = document.querySelectorAll("textarea");

    if (found === undefined || others.length > 0) {
      throw new Error("Expected one box to answer in");
    }

    return found;
  }

  beforeEach(async () => {
    lead = { ...lead, messages: [EMAIL, DIRECT], status: "replied" };
    conversation = conversationFixture(
      [MAILED, THEIR_MAIL, MESSAGE, THEIRS],
      [
        { by: "caller", channel: "email", sendTo: EMAIL.sendTo ?? "" },
        { by: "caller", channel: "direct", sendTo: PROFILE },
      ],
    );
    sending = BOTH_CONNECTED;
    await openPanel();
  });

  it("has words of its own in each box", async () => {
    typeInto(box(), "On LinkedIn");
    await press("Email");
    expect(box().value).toBe("");

    typeInto(box(), "By email");
    await press("Direct message");
    expect(box().value).toBe("On LinkedIn");
    await press("Email");
    expect(box().value).toBe("By email");

    unmountAll();
    await openPanel();
    await press("Email");
    expect(box().value).toBe("By email");
    await press("Direct message");
    expect(box().value).toBe("On LinkedIn");
  });

  it("is offered nothing by email of a LinkedIn answer that was lost on the way", async () => {
    const { promise, reject } = Promise.withResolvers<Response>();
    answerPress = async () => promise;
    typeInto(box(), "On LinkedIn");
    await press("Send reply");
    expect(buttonNamed("Sending…").disabled).toBe(true);

    await press("Email");
    expect(box()).toMatchObject({ readOnly: false, value: "" });
    expect(buttonNamed("Send reply").disabled).toBe(true);

    reject(new TypeError("Failed to fetch"));
    await wait(ANSWERED_MS);
    expect(box().value).toBe("");
    expect(shownText()).not.toContain("Sending isn't available right now.");
    await press("Direct message");
    expect(box().value).toBe("On LinkedIn");
  });
});
