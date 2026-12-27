// @vitest-environment happy-dom
import { errors, httpStatus } from "@huglead/shared/constants";
import type {
  LeadCompanyDto,
  LeadDetailsDto,
  LeadMessageDto,
  LeadSignalDto,
} from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { NO_NEIGHBOURS, type LeadNeighbours } from "../../src/lib/lead-neighbours";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import {
  buttonNamed,
  click,
  inputNamed,
  labelledInput,
  linkNamed,
  mount,
  press,
  typeInto,
  unmountAll,
} from "../support/dom";
import { contactFixture, leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const ANSWERED_MS = 20;
const SETTLED_MS = 200;
const STAYED_MS = 600;
const DRAFTING_REFRESH_MS = 2000;
const LOOKUP_REFRESH_MS = 15_000;
const LEAD_IDS = ["lead-1", "lead-2", "lead-3", "lead-4", "lead-5"] as const;
const [LEAD_ID] = LEAD_IDS;

const COMPANY: LeadCompanyDto = {
  description: null,
  industry: null,
  linkedinUrl: null,
  location: null,
  logoUrl: null,
  name: "Orbit",
  size: null,
  website: null,
  xUrl: null,
};

type Answer = (leadId?: string) => LeadDetailsDto | null | Promise<LeadDetailsDto>;

interface ContactCall {
  body: unknown;
  method: string | undefined;
}

let answers: Record<"contact" | "contact-lookup" | "GET" | "opened" | "rejection" | "sent", Answer>;
let contactCalls: ContactCall[];
let refusal: { code: string; status: number } | null;
let isListed: boolean;
let opened: { body: unknown; leadId: string | undefined }[];
let sentBodies: unknown[];
let step: (leadId: string) => void;

function neighboursOf(leadId: string): LeadNeighbours {
  const index = LEAD_IDS.findIndex((id) => id === leadId);
  const next = LEAD_IDS[index + 1];
  const previous = LEAD_IDS[index - 1];

  return {
    next: next === undefined ? null : { leadId: next, page: 1 },
    previous: previous === undefined ? null : { leadId: previous, page: 1 },
  };
}

function Panel() {
  const [leadId, setLeadId] = useState<string>(LEAD_ID);
  step = (next) => act(() => setLeadId(next));

  return createElement(LeadPanel, {
    leadId,
    neighbours: isListed ? neighboursOf(leadId) : NO_NEIGHBOURS,
    onChanged: vi.fn(),
    onClose: vi.fn(),
    onPickStatus: vi.fn(),
    onStep: (neighbour) => setLeadId(neighbour.leadId),
    organizationId: ORGANIZATION_ID,
    summary: undefined,
  });
}

function isAction(action: string | undefined): action is Exclude<keyof typeof answers, "GET"> {
  return action !== undefined && action !== "" && action in answers;
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const [, leadId, action] =
    pathname
      .split("/leads/")
      .at(-1)
      ?.match(/^([^/]+)\/?(.*)$/u) ?? [];

  if (action === "opened") {
    opened.push({ body: JSON.parse(String(init?.body)), leadId });
  }

  if (action === "sent" && init?.method === "PUT") {
    sentBodies.push(JSON.parse(String(init.body)));
  }

  if (action === "contact" || action === "contact-lookup") {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    contactCalls.push({ body, method: init?.method });

    if (refusal !== null) {
      const { code, status } = refusal;
      return Response.json({ message: code, success: false }, { status });
    }
  }

  const data = await answers[isAction(action) ? action : "GET"](leadId);

  return data === null
    ? Response.json({ error: "Internal error", success: false }, { status: httpStatus.BAD_GATEWAY })
    : Response.json({ data, success: true });
};

function pass(milliseconds: number): Promise<unknown> {
  return act(() => vi.advanceTimersByTimeAsync(milliseconds));
}

function shownText(): string {
  return document.body.textContent;
}

async function openPanel(): Promise<void> {
  mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ApiClientProvider, { children: createElement(Panel), fetch: answerCall }),
    ),
  );
  await pass(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  isListed = true;
  contactCalls = [];
  opened = [];
  sentBodies = [];
  refusal = null;
  const drafting = leadDetailsFixture({ draft: "drafting" });
  answers = {
    contact: () => leadDetailsFixture(),
    "contact-lookup": () => leadDetailsFixture({ contactSearch: "searching", id: LEAD_ID }),
    GET: () => leadDetailsFixture(),
    opened: () => drafting,
    rejection: () => leadDetailsFixture({ status: "rejected" }),
    sent: () => leadDetailsFixture({ status: "contacted" }),
  };
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("opening a lead", () => {
  it("asks for its message once the reader stayed, and shows it without a reload", async () => {
    await openPanel();
    await pass(STAYED_MS - 2);
    expect(opened).toEqual([]);
    expect(shownText()).toContain("Drafting a reply…");

    await pass(2);
    expect(opened).toEqual([{ body: { retry: false }, leadId: LEAD_ID }]);

    const written = leadDetailsFixture({
      messages: [
        { channel: "direct", sendTo: null, sent: false, subject: null, text: "Hi Robin, a look?" },
      ],
    });
    answers.GET = () => written;
    await pass(DRAFTING_REFRESH_MS);

    expect(shownText()).toContain("Hi Robin, a look?");
    expect(shownText()).not.toContain("Drafting a reply…");
    expect(opened).toHaveLength(1);
  });

  it("asks only for the lead the reader stops on when stepping quickly", async () => {
    await openPanel();

    for (const leadId of LEAD_IDS.slice(1)) {
      await pass(STAYED_MS / 2);
      step(leadId);
    }

    await pass(STAYED_MS * 2);
    expect(opened).toEqual([{ body: { retry: false }, leadId: LEAD_IDS.at(-1) }]);
  });

  it("waits until the lead was looked up", async () => {
    answers.GET = () => leadDetailsFixture({ status: "new" });
    await openPanel();
    await pass(STAYED_MS * 2);
    expect(opened).toEqual([]);

    answers.GET = () => leadDetailsFixture();
    await pass(LOOKUP_REFRESH_MS + STAYED_MS);
    expect(opened).toHaveLength(1);
  });

  it("asks again only when the reader presses Try again", async () => {
    answers.GET = () => leadDetailsFixture({ draft: "failed" });
    answers.opened = answers.GET;
    await openPanel();
    await pass(STAYED_MS + LOOKUP_REFRESH_MS);
    expect(opened).toHaveLength(1);

    answers.opened = () => leadDetailsFixture({ draft: "drafting" });
    click(buttonNamed("Try again"));
    await pass(1);

    expect(opened.map(({ body }) => body)).toEqual([{ retry: false }, { retry: true }]);
    expect(shownText()).toContain("Drafting a reply…");
  });

  it("asks for the message again when a rejection is taken back before it was written", async () => {
    await openPanel();
    await pass(STAYED_MS);
    click(buttonNamed("Reject Robin Orbit"));
    await pass(1);

    answers.rejection = () => leadDetailsFixture();
    click(buttonNamed("Undo"));
    await pass(1 + STAYED_MS);

    expect(opened).toHaveLength(2);
    expect(shownText()).toContain("Drafting a reply…");
  });

  it("says that the message couldn't be written when the request fails", async () => {
    answers.opened = () => null;
    await openPanel();
    await pass(STAYED_MS);

    expect(shownText()).toContain("We couldn't write this reply.");
  });

  it.each([
    ["the opening", "opened", STAYED_MS],
    ["a refresh", "GET", STAYED_MS + DRAFTING_REFRESH_MS],
  ] as const)("keeps a rejection when %s answers after it", async (_, late, askedAfterMs) => {
    const { promise, resolve } = Promise.withResolvers<LeadDetailsDto>();
    await openPanel();
    answers[late] = () => promise;
    await pass(askedAfterMs);

    click(buttonNamed("Reject Robin Orbit"));
    await pass(1);
    resolve(leadDetailsFixture({ draft: "drafting" }));
    await pass(1);

    expect(shownText()).toContain("Rejected");
    expect(shownText()).not.toContain("Drafting a reply…");
  });
});

describe("opening a lead that needs no message", () => {
  it("fills in what is found about the company, without a reload", async () => {
    const lead = leadDetailsFixture({ status: "contacted" });
    answers.GET = () => lead;
    answers.opened = () => ({ ...lead, companyLookup: "searching" });
    await openPanel();
    await pass(STAYED_MS);
    expect(opened).toEqual([{ body: { retry: false }, leadId: LEAD_ID }]);

    answers.GET = () => ({
      ...lead,
      companyDetails: { ...COMPANY, description: "Design for clinics" },
    });
    await pass(DRAFTING_REFRESH_MS);
    expect(shownText()).toContain("Design for clinics");

    await pass(LOOKUP_REFRESH_MS);
    expect(opened).toHaveLength(1);
  });

  it.each(["new", "hidden", "rejected"] as const)("starts nothing for one %s", async (status) => {
    answers.GET = () => leadDetailsFixture({ status });
    await openPanel();
    await pass(STAYED_MS * 3);

    expect(opened).toEqual([]);
  });
});

describe("marking a lead as contacted", () => {
  const message: LeadMessageDto = {
    channel: "direct",
    sendTo: null,
    sent: false,
    subject: null,
    text: "Hi Robin, a look?",
  };
  const cases: [string, Partial<LeadDetailsDto>, Partial<LeadDetailsDto>][] = [
    ["its message", { messages: [message] }, { messages: [{ ...message, sent: true }] }],
    ["a lead without one", { draft: "limit_reached" }, {}],
  ];

  it.each(cases)("keeps the keyboard at the message, for %s", async (_, ready, contacted) => {
    answers.GET = () => leadDetailsFixture(ready);
    answers.opened = answers.GET;
    answers.sent = () => leadDetailsFixture({ ...contacted, status: "contacted" });
    await openPanel();
    const section = buttonNamed("Mark as sent").closest("section");

    click(buttonNamed("Mark as sent"));
    await pass(1);
    expect(shownText()).toContain("Not sent after all?");
    expect(document.activeElement).toBe(section);

    answers.sent = answers.GET;
    click(buttonNamed("Undo"));
    await pass(1);
    expect(shownText()).not.toContain("Not sent after all?");
    expect(document.activeElement).toBe(section);
  });
});

describe("opening the place where a message is sent", () => {
  const ASKED = "Did you send it?";
  const OPEN = "Copy and open Reddit";
  const YES = "Yes, mark as sent";
  const DIRECT: LeadMessageDto = {
    channel: "direct",
    sendTo: "https://reddit.com/user/late_payer_7",
    sent: false,
    subject: null,
    text: "Hi Robin, a look?",
  };
  const REPLY: LeadMessageDto = {
    ...DIRECT,
    channel: "reply",
    sendTo: "https://www.reddit.com/r/smallbusiness/comments/1abc/",
  };
  let browser: string[];

  function serve(lead: Partial<LeadDetailsDto>): void {
    answers.GET = (id) => leadDetailsFixture({ id, ...lead });
    answers.opened = answers.GET;
  }

  function followLink(event: MouseEvent): void {
    const link = event.target instanceof Element ? event.target.closest("a") : null;

    if (link !== null && !event.defaultPrevented) {
      browser.push(`${link.target} ${link.href}`);
      event.preventDefault();
    }
  }

  async function openTab(name: string): Promise<void> {
    const tabs = [...document.querySelectorAll<HTMLElement>("[role=tab]")];
    click(tabs.find(({ textContent }) => textContent === name) ?? expect.fail(`No tab "${name}"`));
    await pass(SETTLED_MS);
  }

  beforeEach(() => {
    browser = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation((text) => {
      browser.push(`copy ${text}`);
      return Promise.resolve();
    });
    document.addEventListener("click", followLink);
    serve({ messages: [DIRECT] });
  });

  afterEach(() => document.removeEventListener("click", followLink));

  it("copies first, then opens it and asks, and marks what was copied only on a yes", async () => {
    await openPanel();
    click(linkNamed(OPEN));
    await pass(1);

    expect(browser).toEqual([
      "copy Hi Robin, a look?",
      "_blank https://www.reddit.com/message/compose/?to=late_payer_7&subject=About%20your%20post&message=Hi%20Robin%2C%20a%20look%3F",
    ]);
    expect(shownText()).toContain(ASKED);
    expect(shownText()).not.toContain("Mark as sent");
    expect(sentBodies).toEqual([]);

    const section = linkNamed(OPEN).closest("section");
    answers.sent = () =>
      leadDetailsFixture({ messages: [{ ...DIRECT, sent: true }], status: "contacted" });
    click(buttonNamed(YES));
    await pass(1);
    expect(sentBodies).toEqual([{ channel: "direct", text: "Hi Robin, a look?" }]);
    expect(shownText()).toContain("Not sent after all?");
    expect(shownText()).not.toContain(ASKED);
    expect(document.activeElement).toBe(section);
    click(linkNamed("Open profile"));
    expect(browser.slice(2)).toEqual([`_blank ${DIRECT.sendTo ?? ""}`]);

    answers.sent = answers.GET;
    click(buttonNamed("Undo"));
    await pass(1);
    expect(buttonNamed("Mark as sent")).toBeDefined();
    expect(shownText()).not.toContain(ASKED);
  });

  it("leaves the lead as it was on a no, and asks again after the next press", async () => {
    await openPanel();
    const main = linkNamed(OPEN);
    click(main);
    await pass(1);
    expect(document.activeElement).toBe(main);

    click(buttonNamed("Not yet"));
    expect(document.activeElement).toBe(main.closest("section"));
    expect(shownText()).not.toContain(ASKED);
    expect(buttonNamed("Mark as sent")).toBeDefined();
    expect(sentBodies).toEqual([]);

    click(main);
    await pass(1);
    expect(shownText()).toContain(ASKED);
  });

  it("asks only at the message that was opened, also after a look at the other one", async () => {
    serve({ messages: [DIRECT, REPLY] });
    await openPanel();
    click(linkNamed(OPEN));

    await openTab("Public reply");
    expect(shownText()).not.toContain(ASKED);
    expect(buttonNamed("Mark as sent")).toBeDefined();

    await openTab("Direct message");
    expect(shownText()).toContain(ASKED);
    expect(shownText()).not.toContain("Mark as sent");
  });

  it("records the copied text when the message was rewritten, and tries again after a failure", async () => {
    serve({ draft: "drafting", messages: [DIRECT] });
    await openPanel();
    click(linkNamed(OPEN));
    serve({ draft: "drafting", messages: [{ ...DIRECT, text: "Hello Robin" }] });
    await pass(DRAFTING_REFRESH_MS);
    expect(shownText()).toContain("Hello Robin");

    answers.sent = () => null;
    click(buttonNamed(YES));
    await pass(SETTLED_MS);
    expect(shownText()).toContain(ASKED);
    click(buttonNamed("Try again"));
    await pass(ANSWERED_MS);

    const copied = { channel: "direct", text: "Hi Robin, a look?" };
    expect(sentBodies).toEqual([copied, copied]);
  });

  it("stops asking once somebody else marked the lead, for good", async () => {
    serve({ draft: "drafting", messages: [DIRECT] });
    await openPanel();
    click(linkNamed(OPEN));

    serve({ draft: "drafting", messages: [DIRECT], status: "contacted" });
    await pass(DRAFTING_REFRESH_MS);
    expect(shownText()).not.toContain(ASKED);

    serve({ draft: "drafting", messages: [DIRECT] });
    await pass(DRAFTING_REFRESH_MS);
    expect(buttonNamed("Mark as sent")).toBeDefined();
    expect(shownText()).not.toContain(ASKED);
  });

  it("forgets the question with a step to another lead", async () => {
    await openPanel();
    click(linkNamed(OPEN));

    step(LEAD_IDS[1]);
    await pass(1);
    step(LEAD_ID);
    await pass(1);

    expect(buttonNamed("Mark as sent")).toBeDefined();
    expect(shownText()).not.toContain(ASKED);
  });

  it("asks nothing when the lead isn't ready", async () => {
    serve({ messages: [DIRECT], status: "replied" });
    await openPanel();
    click(linkNamed(OPEN));
    await pass(1);

    expect(browser).toHaveLength(2);
    expect(shownText()).not.toContain(ASKED);
  });

  it("still opens the site when the browser refuses the copy, with the message selected", async () => {
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new DOMException("Write permission denied.", "NotAllowedError"),
    );
    await openPanel();
    click(linkNamed(OPEN));
    await pass(1);

    expect(browser).toHaveLength(1);
    expect(shownText()).toMatch(/Did you send it\?.*Your browser blocked copying\./u);
    expect(window.getSelection()?.toString()).toBe("Hi Robin, a look?");
  });
});

describe("stepping through the list", () => {
  beforeEach(() => {
    answers.GET = (leadId) =>
      leadDetailsFixture({ id: leadId, name: `Robin of ${leadId ?? ""}`, status: "hidden" });
  });

  it("keeps the panel and the keyboard on the arrow, and says whose lead is shown", async () => {
    await openPanel();
    const dialog = document.querySelector("[role=dialog]");
    const live = document.querySelector("[aria-live=polite]");
    const next = buttonNamed("Next lead");
    expect(live?.textContent).toBe("");

    click(next);
    await pass(1);

    expect(document.querySelector("h2")?.textContent).toBe("Robin of lead-2");
    expect(live?.textContent).toBe("Robin of lead-2");
    expect(document.querySelector("[role=dialog]")).toBe(dialog);
    expect(document.activeElement).toBe(next);

    click(buttonNamed("Previous lead"));
    await pass(1);
    expect(live?.textContent).toBe("Robin of lead-1");
  });

  it("stops at the ends, with the arrow still in reach of the keyboard", async () => {
    await openPanel();
    const previous = buttonNamed("Previous lead");
    expect(previous.getAttribute("aria-disabled")).toBe("true");

    click(previous);
    await pass(1);

    expect(document.querySelector("h2")?.textContent).toBe("Robin of lead-1");
    expect(document.activeElement).toBe(previous);
  });

  it("goes nowhere from a lead that isn't in the list", async () => {
    isListed = false;
    await openPanel();

    expect(buttonNamed("Next lead").getAttribute("aria-disabled")).toBe("true");
    expect(buttonNamed("Previous lead").getAttribute("aria-disabled")).toBe("true");
  });
});

describe("the signals of a lead", () => {
  const signals = Array.from({ length: 7 }, (_, index): LeadSignalDto => ({
    id: `signal-${String(index)}`,
    kind: "asking",
    postedAt: "2026-06-01T08:00:00.000Z",
    source: "linkedin",
    text: `Question ${String(index)}\nin two lines`,
    url: "https://www.linkedin.com/posts/robin",
    whyNow: null,
  }));

  function signalRows(): HTMLButtonElement[] {
    return [...document.querySelectorAll<HTMLButtonElement>("li > button[aria-expanded]")];
  }

  it("are one line each until one is opened", async () => {
    answers.GET = () => leadDetailsFixture({ signals: signals.slice(0, 1), status: "hidden" });
    await openPanel();
    const [row] = signalRows();
    const details = document.getElementById(row?.getAttribute("aria-controls") ?? "");
    expect(shownText()).toContain("1 signal");
    expect(row?.textContent).toContain("Asked \u00b7 Question 0 in two lines");
    expect(details?.hidden).toBe(true);

    click(row ?? expect.fail("No signal"));

    expect(row?.getAttribute("aria-expanded")).toBe("true");
    expect(row?.textContent).not.toContain("Question 0");
    expect(details?.hidden).toBe(false);
    expect(details?.textContent).toBe("Question 0\nin two linesOpen on LinkedIn");
  });

  it("show five at first, and take the keyboard to the ones that follow", async () => {
    answers.GET = () => leadDetailsFixture({ signals, status: "hidden" });
    await openPanel();
    expect(shownText()).toContain("7 signals");
    expect(signalRows()).toHaveLength(5);

    click(buttonNamed("Load more"));

    expect(signalRows()).toHaveLength(7);
    expect(document.activeElement).toBe(signalRows()[5]);
    expect(shownText()).not.toContain("Load more");
  });
});

describe("the company of a lead", () => {
  it("shows its facts without a written label, and links to its pages by name", async () => {
    answers.GET = () =>
      leadDetailsFixture({
        companyDetails: {
          ...COMPANY,
          industry: "Design",
          linkedinUrl: "https://www.linkedin.com/company/orbit",
          size: "11-50",
          website: "https://orbit.example",
        },
        status: "hidden",
      });
    await openPanel();

    expect(shownText()).toContain("11 to 50 employees");
    expect([...document.querySelectorAll("dt")].map(({ textContent }) => textContent)).toEqual([
      "Industry",
      "Company size",
      "Location",
    ]);
    expect(
      [...document.querySelectorAll("a[aria-label]")].map((link) =>
        link.getAttribute("aria-label"),
      ),
    ).toEqual(["Orbit website", "Orbit on LinkedIn"]);
  });

  it("says so when only the company was not found", async () => {
    answers.GET = () => leadDetailsFixture({ company: null, status: "hidden" });
    await openPanel();

    expect(shownText()).toContain("Studio owner");
    expect(shownText()).toContain("No company found");
  });

  it("says in one line that neither a position nor a company was found", async () => {
    answers.GET = () => leadDetailsFixture({ company: null, role: null, status: "hidden" });
    await openPanel();

    expect(shownText().match(/No [a-z ]+ found/gu)).toEqual(["No position or company found"]);
  });
});

describe("the contact details of a lead", () => {
  const NOTHING_TYPED = contactFixture().edited;
  const EMAIL = "robin@orbit.example";
  const FROM_REDDIT: Partial<LeadDetailsDto> = {
    contact: contactFixture({ canTypeCompany: true }),
    contactSearch: "needs_details",
    name: "late_payer_7",
    profiles: {
      linkedin: null,
      reddit: { url: "https://www.reddit.com/user/late_payer_7", username: "late_payer_7" },
      x: null,
    },
  };

  function shownLead(lead: Partial<LeadDetailsDto>): LeadDetailsDto {
    return leadDetailsFixture({ draft: "limit_reached", id: LEAD_ID, ...lead });
  }

  function serve(lead: Partial<LeadDetailsDto>): LeadDetailsDto {
    const served = shownLead(lead);
    answers.GET = () => served;
    answers.opened = () => served;

    return served;
  }

  function submit(input: HTMLInputElement): Promise<unknown> {
    return act(async () => {
      input.form?.requestSubmit();
      await vi.advanceTimersByTimeAsync(ANSWERED_MS);
    });
  }

  it("changes a name in its place, and gives the keyboard back to the pencil", async () => {
    serve({});
    answers.contact = () =>
      shownLead({
        contact: contactFixture({ edited: { ...NOTHING_TYPED, name: "Robin Quill" } }),
        name: "Robin Quill",
      });
    await openPanel();

    click(buttonNamed("Edit name"));
    const input = inputNamed("Name");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Robin Orbit");
    typeInto(input, "Robin Quill");
    await submit(input);

    expect(contactCalls).toEqual([{ body: { name: "Robin Quill" }, method: "PATCH" }]);
    expect(document.querySelector("h2")?.textContent).toBe("Robin Quill");
    expect(document.activeElement).toBe(buttonNamed("Edit name"));

    click(buttonNamed("Edit name"));
    click(buttonNamed("Reset"));
    await pass(ANSWERED_MS);
    expect(contactCalls.at(-1)).toEqual({ body: { name: null }, method: "PATCH" });
  });

  it("closes only the editor on Escape, and sends nothing for a value that stays the same", async () => {
    serve({});
    await openPanel();

    click(buttonNamed("Edit position"));
    typeInto(inputNamed("Position"), "Owner");
    press("Escape");
    expect(document.activeElement).toBe(buttonNamed("Edit position"));
    expect(document.querySelector("[role=dialog]")).not.toBeNull();

    click(buttonNamed("Edit position"));
    await submit(inputNamed("Position"));
    expect(document.activeElement).toBe(buttonNamed("Edit position"));
    expect(contactCalls).toEqual([]);
  });

  it("keeps a wrong profile in the field with an example, and says when one can't be added", async () => {
    serve({});
    await openPanel();

    click(buttonNamed("Add LinkedIn"));
    const input = inputNamed("LinkedIn profile");
    typeInto(input, "linkedin.com/company/orbit");
    await submit(input);
    expect(shownText()).toContain("Enter a LinkedIn profile, like linkedin.com/in/name");
    expect(contactCalls).toEqual([]);

    refusal = { code: errors.PROFILE_UNAVAILABLE, status: httpStatus.BAD_REQUEST };
    typeInto(input, "robin-orbit");
    await submit(input);
    expect(shownText()).toContain("This profile can't be added.");
    expect(input.value).toBe("robin-orbit");
    expect(document.activeElement).toBe(input);
  });

  it("asks for the Email message once an email is added", async () => {
    serve({ contactSearch: "no_email" });
    await openPanel();
    await pass(STAYED_MS);
    expect(shownText()).toContain("No email found.");
    expect(opened).toHaveLength(1);

    answers.contact = () =>
      serve({
        contact: contactFixture({ edited: { ...NOTHING_TYPED, email: EMAIL }, email: EMAIL }),
      });
    click(buttonNamed("Add email"));
    typeInto(inputNamed("Email"), EMAIL);
    await submit(inputNamed("Email"));

    expect(document.querySelector(`a[href="mailto:${EMAIL}"]`)?.textContent).toBe(EMAIL);
    expect(document.activeElement).toBe(buttonNamed("Edit email"));
    await pass(STAYED_MS);
    expect(opened).toHaveLength(2);
  });

  it("shows that it searches, then what was found, without a reload", async () => {
    serve({ contactSearch: "available" });
    await openPanel();
    await pass(STAYED_MS);

    click(buttonNamed("Find contact details"));
    await pass(ANSWERED_MS);
    expect(contactCalls).toEqual([{ body: {}, method: "POST" }]);
    expect(document.querySelector("[role=status]")?.textContent).toBe("Searching…");
    expect(document.querySelector("button[aria-busy]")).not.toBeNull();

    serve({ contact: contactFixture({ email: EMAIL }) });
    await pass(DRAFTING_REFRESH_MS);
    expect(shownText()).toContain(EMAIL);
    expect(shownText()).not.toContain("Searching…");
    expect(document.activeElement).not.toBe(document.body);

    await pass(STAYED_MS + DRAFTING_REFRESH_MS);
    expect(opened).toHaveLength(2);
  });

  it("asks what the reader knows about a Reddit account, and keeps it when it is too little", async () => {
    serve(FROM_REDDIT);
    await openPanel();
    expect(shownText()).toContain("Reddit doesn't show who this is. Do you know?");
    expect(shownText()).not.toContain("Find contact details");

    click(buttonNamed("Add what you know"));
    expect(document.activeElement).toBe(labelledInput("LinkedIn or X profile"));
    typeInto(labelledInput("Full name"), "Robin");
    refusal = { code: errors.CONTACT_DETAILS_NEEDED, status: httpStatus.BAD_REQUEST };
    await submit(labelledInput("Full name"));

    expect(contactCalls).toEqual([{ body: { company: null, name: "Robin" }, method: "POST" }]);
    expect(shownText()).toContain(
      "Add a LinkedIn profile, or a full name with a company or X profile.",
    );
    expect(labelledInput("Full name").value).toBe("Robin");

    press("Escape");
    expect(document.activeElement).toBe(buttonNamed("Add what you know"));
  });

  it("saves the details of a Reddit account without a search, or searches with them", async () => {
    serve(FROM_REDDIT);
    answers.contact = () => shownLead(FROM_REDDIT);
    await openPanel();

    click(buttonNamed("Add what you know"));
    typeInto(labelledInput("Company"), "Orbit");
    click(buttonNamed("Only save"));
    await pass(ANSWERED_MS);
    expect(contactCalls).toEqual([{ body: { company: "Orbit", name: null }, method: "PATCH" }]);
    expect(document.activeElement).toBe(buttonNamed("Add what you know"));

    click(buttonNamed("Add what you know"));
    typeInto(labelledInput("LinkedIn or X profile"), "robin-orbit");
    await submit(labelledInput("LinkedIn or X profile"));
    expect(shownText()).toContain("Enter the whole address");
    expect(contactCalls).toHaveLength(1);

    typeInto(labelledInput("LinkedIn or X profile"), "linkedin.com/in/robin-orbit");
    await submit(labelledInput("LinkedIn or X profile"));
    expect(contactCalls.at(-1)).toEqual({
      body: { company: null, linkedinUrl: "https://linkedin.com/in/robin-orbit", name: null },
      method: "POST",
    });
    expect(buttonNamed("Searching…").disabled).toBe(true);
  });

  it("fills in a profile from the person's bio for the reader to check", async () => {
    serve({
      ...FROM_REDDIT,
      contact: contactFixture({ suggestedProfileUrl: "https://linkedin.com/in/robin-orbit" }),
    });
    await openPanel();

    click(buttonNamed("Add what you know"));
    expect(labelledInput("LinkedIn or X profile").value).toBe("linkedin.com/in/robin-orbit");
    expect(shownText()).toContain("From their bio. Check that it's them.");
    expect(contactCalls).toEqual([]);
  });

  it("takes a wrong person off again", async () => {
    serve({
      contact: contactFixture({ email: EMAIL, foundFrom: "added_details" }),
    });
    answers["contact-lookup"] = () => shownLead(FROM_REDDIT);
    await openPanel();
    expect(shownText()).toContain("Found from what you added.");

    click(buttonNamed("Not them?"));
    await pass(ANSWERED_MS);
    expect(contactCalls).toEqual([{ body: null, method: "DELETE" }]);
    expect(shownText()).toContain("late_payer_7");
    expect(shownText()).not.toContain(EMAIL);
  });

  it("takes off somebody Huglead found at the company, and asks who is the right one", async () => {
    serve({ contact: contactFixture({ foundFrom: "company" }), contactSearch: "available" });
    answers["contact-lookup"] = () =>
      shownLead({
        contact: contactFixture({ isCompanyOnly: true }),
        contactSearch: "wrong_person",
        hasPerson: false,
        name: "Orbit",
      });
    await openPanel();
    expect(shownText()).toContain("Found at this company.");

    click(buttonNamed("Not them?"));
    await pass(ANSWERED_MS);
    expect(shownText()).toContain("We haven't found the right person yet.");
    expect(shownText()).not.toContain("Find a person to contact");
    expect(buttonNamed("Add what you know")).toBeDefined();
  });

  it("offers only a search for a person while just the company is known", async () => {
    serve({
      contact: contactFixture({ isCompanyOnly: true }),
      contactSearch: "available",
      hasPerson: false,
    });
    await openPanel();

    expect(buttonNamed("Find a person to contact")).toBeDefined();
    expect(document.querySelector("button[aria-label^=Edit]")).toBeNull();
    expect(shownText()).not.toMatch(/Add email|Add LinkedIn/u);
  });

  it("keeps an edit when the opening answers after it", async () => {
    const { promise, resolve } = Promise.withResolvers<LeadDetailsDto>();
    serve({});
    answers.opened = () => promise;
    await openPanel();
    await pass(STAYED_MS);

    answers.contact = () => serve({ role: "Owner" });
    click(buttonNamed("Edit position"));
    typeInto(inputNamed("Position"), "Owner");
    await submit(inputNamed("Position"));
    resolve(shownLead({}));
    await pass(ANSWERED_MS);

    expect(shownText()).toContain("Owner\u00a0@ Orbit Studio");
  });
});
