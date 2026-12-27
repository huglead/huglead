// @vitest-environment happy-dom
import { httpStatus } from "@huglead/shared/constants";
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
import { buttonNamed, click, mount, unmountAll } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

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

let answers: Record<"GET" | "opened" | "rejection" | "sent", Answer>;
let isListed: boolean;
let opened: { body: unknown; leadId: string | undefined }[];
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

  const isAction = action === "opened" || action === "rejection" || action === "sent";
  const data = await answers[isAction ? action : "GET"](leadId);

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
  opened = [];
  const drafting = leadDetailsFixture({ draft: "drafting" });
  answers = {
    GET: () => leadDetailsFixture(),
    opened: () => drafting,
    rejection: () => leadDetailsFixture({ status: "rejected" }),
    sent: () => leadDetailsFixture({ status: "contacted" }),
  };
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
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
