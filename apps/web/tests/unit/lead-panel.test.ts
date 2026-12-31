// @vitest-environment happy-dom
import { errors, httpStatus, routes } from "@huglead/shared/constants";
import type {
  LeadCompanyDto,
  LeadDetailsDto,
  LeadMessageDto,
  LeadSignalDto,
} from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, useState } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { SessionViewerContext } from "../../src/hooks/useSessionUser";
import { NO_NEIGHBOURS, type LeadNeighbours } from "../../src/lib/lead-neighbours";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import {
  buttonNamed,
  click,
  labelledInput,
  layOutText,
  mount,
  preferReducedMotion,
  press,
  typeInto,
  unmountAll,
} from "../support/dom";
import {
  CAMPAIGN,
  contactFixture,
  leadDetailsFixture,
  leadSignalFixture,
} from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";
import { ORGANIZATION } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const ANSWERED_MS = 20;
const SWAPPED_MS = 150;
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

  if (pathname.endsWith("/sending")) {
    return Response.json({ data: { status: "off" }, success: true });
  }

  const [, leadId, action] =
    pathname
      .split("/leads/")
      .at(-1)
      ?.match(/^([^/]+)\/?(.*)$/u) ?? [];

  if (action === "opened") {
    opened.push({ body: JSON.parse(String(init?.body)), leadId });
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
      createElement(ApiClientProvider, {
        children: createElement(ActiveOrganizationProvider, {
          children: createElement(
            SessionViewerContext,
            { value: { signOut: vi.fn(), user: null } },
            createElement(Panel),
          ),
          organization: ORGANIZATION,
        }),
        fetch: answerCall,
      }),
    ),
  );
  await pass(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  preferReducedMotion();
  isListed = true;
  contactCalls = [];
  opened = [];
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
  vi.restoreAllMocks();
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

  it("keeps the arrows while a lead loads, and offers no decision yet", async () => {
    answers.GET = () => Promise.withResolvers<LeadDetailsDto>().promise;
    await openPanel();
    expect(document.querySelector("footer")?.textContent).toBe("");

    click(buttonNamed("Next lead"));
    await pass(1);
    expect(document.activeElement).toBe(buttonNamed("Next lead"));
    expect(buttonNamed("Previous lead").getAttribute("aria-disabled")).toBeNull();
  });

  it("goes nowhere from a lead that isn't in the list", async () => {
    isListed = false;
    await openPanel();

    expect(buttonNamed("Next lead").getAttribute("aria-disabled")).toBe("true");
    expect(buttonNamed("Previous lead").getAttribute("aria-disabled")).toBe("true");
  });
});

describe("the signals of a lead", () => {
  const signals = Array.from({ length: 7 }, (_, index) =>
    leadSignalFixture({
      id: `signal-${String(index)}`,
      text: `Question ${String(index)}\nin two lines`,
    }),
  );

  function signalRows(): HTMLButtonElement[] {
    return [...document.querySelectorAll<HTMLButtonElement>("li > button[aria-expanded]")];
  }

  function openStates(): (string | null)[] {
    return signalRows().map((row) => row.getAttribute("aria-expanded"));
  }

  function cardAt(index: number): HTMLElement | null {
    return document.getElementById(signalRows()[index]?.getAttribute("aria-controls") ?? "");
  }

  function clickRow(index: number): void {
    click(signalRows()[index] ?? expect.fail("No signal"));
  }

  it("start with only the newest open, and open and close on their own", async () => {
    answers.GET = () => leadDetailsFixture({ signals: signals.slice(0, 3), status: "hidden" });
    await openPanel();
    expect(openStates()).toEqual(["true", "false", "false"]);
    expect(cardAt(0)?.textContent).toBe("Question 0\nin two linesOpen on LinkedIn");
    expect(shownText()).not.toContain("Question 1");

    clickRow(1);
    expect(openStates()).toEqual(["true", "true", "false"]);
    expect(cardAt(1)?.textContent).toContain("Question 1");

    clickRow(0);
    expect(openStates()).toEqual(["false", "true", "false"]);
    expect(shownText()).not.toContain("Question 0");
  });

  it("say why instead of an unknown post, and don't open without anything to show", async () => {
    const given = [
      { id: "reason", source: "web", url: "https://orbit.example/jobs", whyNow: "Hires for sales" },
      { id: "link", source: "x", url: "https://x.com/robin/status/1" },
      { id: "post", text: "Any tips?" },
      { id: "nothing" },
    ] satisfies Partial<LeadSignalDto>[];
    answers.GET = () =>
      leadDetailsFixture({
        signals: given.map((signal) => leadSignalFixture({ text: null, url: null, ...signal })),
        status: "hidden",
      });
    await openPanel();
    clickRow(1);
    clickRow(2);

    expect(shownText()).toContain("4 signals");
    expect([0, 1, 2, 3].map((index) => cardAt(index)?.textContent)).toEqual([
      "Hires for salesOpen page",
      "Open on X",
      "Any tips?",
      undefined,
    ]);
  });

  it("fold a long post behind its last visible word, and unfold it in place", async () => {
    const post = `${"First ten words of a post that goes on. ".repeat(4)}\n\n${"And on. ".repeat(20)}`;
    layOutText(50);
    answers.GET = () =>
      leadDetailsFixture({
        signals: [leadSignalFixture({ text: post, url: null })],
        status: "hidden",
      });
    await openPanel();
    const more = buttonNamed("Show more of the post");
    const folded = cardAt(0)?.textContent;
    expect(folded).toMatch(/^First ten words .*\w \u2026 more$/su);
    expect(folded).not.toContain("\n\n");
    expect(more.getAttribute("aria-expanded")).toBe("false");

    click(more);
    const less = buttonNamed("Show less of the post");
    expect(cardAt(0)?.textContent).toBe(`${post.trim()} less`);
    expect(less.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(less);

    click(less);
    expect(cardAt(0)?.textContent).toBe(folded);
    expect(document.activeElement).toBe(buttonNamed("Show more of the post"));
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

describe("the AI score of a lead", () => {
  it("is the level out of 3 that the list shows, not the number behind it", async () => {
    answers.GET = () => leadDetailsFixture({ score: 88, status: "hidden" });
    await openPanel();

    expect(document.querySelector("[aria-label^='AI score']")?.getAttribute("aria-label")).toBe(
      "AI score 2 of 3, good fit",
    );
    expect(shownText()).not.toMatch(/AI score|88/u);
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
    ]);
    expect(
      [...document.querySelectorAll("a[aria-label]")].map((link) =>
        link.getAttribute("aria-label"),
      ),
    ).toEqual(["Orbit website", "Orbit on LinkedIn"]);
  });

  it("folds a long description the same way as a post", async () => {
    const description = "Designs and builds brands. ".repeat(10).trim();
    layOutText(50);
    answers.GET = () =>
      leadDetailsFixture({ companyDetails: { ...COMPANY, description }, status: "hidden" });
    await openPanel();
    expect(shownText()).not.toContain(description);

    click(buttonNamed("Show more of the description"));
    expect(shownText()).toContain(`${description} less`);

    click(buttonNamed("Show less of the description"));
    expect(shownText()).not.toContain(description);
  });

  it("takes no room when nothing is known about it", async () => {
    answers.GET = () => leadDetailsFixture({ company: null, status: "hidden" });
    await openPanel();

    expect(shownText()).toContain("Studio owner");
    expect(shownText()).not.toMatch(/company found/iu);
  });
});

describe("the header of a lead", () => {
  it("writes a bio in one line, and nothing where neither a position nor a company is known", async () => {
    answers.GET = () =>
      leadDetailsFixture({
        company: null,
        role: "Builds things.\n\nWrites  about it.",
        status: "hidden",
      });
    await openPanel();
    expect(shownText()).toContain("Builds things. Writes about it.");

    answers.GET = () => leadDetailsFixture({ company: null, role: null, status: "hidden" });
    step(LEAD_IDS[1]);
    await pass(1);
    expect(shownText()).not.toMatch(/No [a-z ]+ found/u);
  });

  it("links to the campaign that found the lead, and to each profile by name", async () => {
    answers.GET = () =>
      leadDetailsFixture({
        profiles: {
          linkedin: { url: "https://www.linkedin.com/in/robin", username: "robin" },
          reddit: null,
          x: { url: "https://x.com/robin", username: "robin" },
        },
        status: "hidden",
      });
    await openPanel();
    const links = [...document.querySelectorAll("a")].map((link) => [
      link.getAttribute("aria-label") ?? link.textContent,
      link.getAttribute("href"),
    ]);

    expect(links).toEqual([
      ["Robin Orbit on LinkedIn", "https://www.linkedin.com/in/robin"],
      ["Robin Orbit on X", "https://x.com/robin"],
      [CAMPAIGN.name, `${routes.organizationGoals(ORGANIZATION.slug)}?campaign=${CAMPAIGN.id}`],
    ]);
  });
});

describe("the contact details of a lead", () => {
  const NOTHING_TYPED = contactFixture().edited;
  const EMAIL = "robin@orbit.example";
  const UNKNOWN: Partial<LeadDetailsDto> = {
    contact: contactFixture({ canTypeCompany: true }),
    contactSearch: "needs_details",
    name: "late_payer_7",
  };
  const FROM_REDDIT: Partial<LeadDetailsDto> = {
    ...UNKNOWN,
    contactSearch: "not_offered",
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

  function announcement(): string | undefined {
    return document.querySelector("[role=status]")?.textContent;
  }

  function menuTexts(): string[] {
    return [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
  }

  async function pickCopy(): Promise<void> {
    click(buttonNamed("Email"));
    await pass(1);
    const copy = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].at(-1);
    click(copy ?? expect.fail("No menu"));
    await pass(1);
  }

  function editor(): HTMLElement | null {
    return document.querySelector("form")?.closest<HTMLElement>("[role=dialog]") ?? null;
  }

  it("changes several details with one request, and gives the keyboard back to the pencil", async () => {
    serve({});
    const typed = { location: "Porto, Portugal", name: "Robin Quill" };
    answers.contact = () =>
      shownLead({ ...typed, contact: contactFixture({ edited: { ...NOTHING_TYPED, ...typed } }) });
    await openPanel();

    click(buttonNamed("Edit details"));
    const name = labelledInput("Full name");
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe("Robin Orbit");
    expect(labelledInput("Location").value).toBe("Lisbon, Portugal");
    typeInto(name, typed.name);
    typeInto(labelledInput("Location"), typed.location);
    await submit(name);
    await pass(1);

    expect(contactCalls).toEqual([{ body: typed, method: "PATCH" }]);
    expect(editor()).toBeNull();
    expect(document.querySelector("h2")?.textContent).toBe(typed.name);
    expect(shownText()).toContain(typed.location);
    expect(document.activeElement).toBe(buttonNamed("Edit details"));

    answers.contact = () => shownLead({});
    click(buttonNamed("Edit details"));
    typeInto(labelledInput("Location"), "");
    await submit(labelledInput("Location"));
    expect(contactCalls.at(-1)).toEqual({ body: { location: null }, method: "PATCH" });
  });

  it("closes only the dialog on Escape, and sends nothing when nothing changed", async () => {
    serve({});
    await openPanel();

    click(buttonNamed("Edit details"));
    typeInto(labelledInput("Position"), "Owner");
    press("Escape");
    await pass(1);
    expect(editor()).toBeNull();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
    expect(document.activeElement).toBe(buttonNamed("Edit details"));

    click(buttonNamed("Edit details"));
    expect(labelledInput("Position").value).toBe("Studio owner");
    await submit(labelledInput("Position"));
    await pass(1);
    expect(editor()).toBeNull();
    expect(contactCalls).toEqual([]);
  });

  it("shows what is wrong under its field, and says when a profile can't be added", async () => {
    serve({});
    await openPanel();

    click(buttonNamed("Edit details"));
    const [email, profile] = [labelledInput("Email"), labelledInput("LinkedIn profile")];
    typeInto(email, "abc");
    typeInto(profile, "robin-orbit");
    await submit(profile);
    expect(shownText()).toContain("Enter a valid email");
    expect(document.activeElement).toBe(email);
    expect(contactCalls).toEqual([]);

    refusal = { code: errors.PROFILE_UNAVAILABLE, status: httpStatus.BAD_REQUEST };
    typeInto(email, "");
    await submit(email);
    expect(shownText()).toContain("This profile can't be added.");
    expect(shownText()).not.toContain("Enter a valid email");
    expect(profile.value).toBe("robin-orbit");
    expect(document.activeElement).toBe(profile);
  });

  it("can't be closed or sent twice while it saves, and keeps everything when that fails", async () => {
    const { promise, resolve } = Promise.withResolvers<LeadDetailsDto>();
    serve({});
    answers.contact = () => promise;
    await openPanel();

    click(buttonNamed("Edit details"));
    const position = labelledInput("Position");
    typeInto(position, "Owner");
    await submit(position);
    await submit(position);
    press("Escape");
    await pass(1);
    expect(contactCalls).toHaveLength(1);
    expect(editor()).not.toBeNull();
    resolve(shownLead({ role: "Owner" }));
    await pass(ANSWERED_MS);
    expect(editor()).toBeNull();

    refusal = { code: errors.INTERNAL_SERVER_ERROR, status: httpStatus.BAD_GATEWAY };
    click(buttonNamed("Edit details"));
    typeInto(labelledInput("Position"), "Director");
    await submit(labelledInput("Position"));
    expect(shownText()).toContain("Couldn't save this. Please try again.");
    expect(labelledInput("Position").value).toBe("Director");
    await pass(SWAPPED_MS);
    expect(document.activeElement).toBe(buttonNamed("Try again"));

    refusal = null;
    answers.contact = () => shownLead({ role: "Director" });
    click(buttonNamed("Try again"));
    await pass(ANSWERED_MS);
    expect(contactCalls.at(-1)).toEqual({ body: { position: "Director" }, method: "PATCH" });
    expect(editor()).toBeNull();
  });

  it("asks for the Email message once an email is added", async () => {
    serve({ contactSearch: "no_email" });
    await openPanel();
    await pass(STAYED_MS);
    expect(opened).toHaveLength(1);

    answers.contact = () =>
      serve({
        contact: contactFixture({ edited: { ...NOTHING_TYPED, email: EMAIL }, email: EMAIL }),
      });
    click(buttonNamed("Not found. No email found. Edit details."));
    typeInto(labelledInput("Email"), EMAIL);
    await submit(labelledInput("Email"));

    expect(buttonNamed("Email")).toBeDefined();
    expect(document.activeElement).toBe(buttonNamed("Edit details"));
    await pass(STAYED_MS);
    expect(opened).toHaveLength(2);
  });

  it("shows that it searches, then what was found, and keeps the keyboard there", async () => {
    serve({ contactSearch: "available" });
    await openPanel();
    await pass(STAYED_MS);
    const find = buttonNamed("Find email for Robin Orbit");

    click(find);
    await pass(ANSWERED_MS);
    expect(contactCalls).toEqual([{ body: {}, method: "POST" }]);
    expect(announcement()).toBe("Searching\u2026");
    expect(find.getAttribute("aria-busy")).toBe("true");
    expect(find.textContent).toBe("Find email");
    expect(document.activeElement).toBe(find);

    click(find);
    await pass(ANSWERED_MS);
    expect(contactCalls).toHaveLength(1);

    serve({ contact: contactFixture({ email: EMAIL }) });
    await pass(DRAFTING_REFRESH_MS);
    expect(announcement()).toBe("Email found.");
    expect(document.activeElement).toBe(buttonNamed("Email"));

    await pass(STAYED_MS + DRAFTING_REFRESH_MS);
    expect(opened).toHaveLength(2);
  });

  it("says that a search found nothing, and keeps the keyboard on its button", async () => {
    serve({ contactSearch: "searching" });
    await openPanel();
    const slot = buttonNamed("Find email. Searching\u2026");
    act(() => slot.focus());

    serve({ contactSearch: "not_found" });
    await pass(DRAFTING_REFRESH_MS);
    expect(announcement()).toBe("No contact details found.");
    expect(document.activeElement).toBe(slot);
    expect(slot.textContent).toBe("Not found");
    expect(slot.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("searches again after a refused search, and offers the first one once something changed", async () => {
    serve({ contactSearch: "available" });
    refusal = { code: errors.INTERNAL_SERVER_ERROR, status: httpStatus.BAD_GATEWAY };
    await openPanel();
    click(buttonNamed("Find email for Robin Orbit"));
    await pass(ANSWERED_MS);
    expect(announcement()).toBe("We couldn't search right now.");

    click(buttonNamed("We couldn't search right now. Try again."));
    await pass(ANSWERED_MS);
    expect(contactCalls.map(({ method }) => method)).toEqual(["POST", "POST"]);

    refusal = null;
    answers.contact = () =>
      shownLead({
        contact: contactFixture({ edited: { ...NOTHING_TYPED, name: "Robin Quill" } }),
        contactSearch: "available",
        name: "Robin Quill",
      });
    click(buttonNamed("Edit details"));
    typeInto(labelledInput("Full name"), "Robin Quill");
    await submit(labelledInput("Full name"));
    expect(buttonNamed("Find email for Robin Quill")).toBeDefined();
  });

  it("can't search at the month's limit, and says why", async () => {
    serve({ contactSearch: "limit_reached" });
    await openPanel();
    const slot = buttonNamed("Find email. You've reached this month's limit for contact searches.");
    expect(slot.getAttribute("aria-disabled")).toBe("true");
    expect(slot.disabled).toBe(false);

    click(slot);
    await pass(ANSWERED_MS);
    expect(contactCalls).toEqual([]);
  });

  it("only saves what the reader knows about a Reddit account, and then says no more about it", async () => {
    serve(FROM_REDDIT);
    await openPanel();
    click(buttonNamed("Reddit doesn't show who this is. Add details."));
    const profile = labelledInput("LinkedIn profile");
    expect(document.activeElement).toBe(profile);

    const linkedinUrl = "https://linkedin.com/in/robin-orbit";
    answers.contact = () =>
      shownLead({
        ...FROM_REDDIT,
        contact: contactFixture({ edited: { ...NOTHING_TYPED, linkedinUrl } }),
      });
    typeInto(profile, linkedinUrl);
    await submit(profile);

    expect(contactCalls).toEqual([{ body: { linkedinUrl }, method: "PATCH" }]);
    expect(document.activeElement).toBe(buttonNamed("Add details."));
  });

  it("opens the mail app with the suggested subject, and says that an email is at another company", async () => {
    serve({
      contact: contactFixture({
        email: EMAIL,
        emailAt: { kind: "other_company", name: "globex.example" },
      }),
      draft: null,
      messages: [
        { channel: "email", sendTo: EMAIL, sent: false, subject: "Two & more?", text: "Hi Robin" },
      ],
    });
    await openPanel();
    expect(shownText()).not.toContain("At globex.example");

    click(buttonNamed("Email"));
    await pass(1);
    expect(menuTexts()).toEqual(["Send an email", "Copy email address"]);
    expect(shownText()).toContain(`${EMAIL}At globex.example, not Orbit Studio`);
    expect(document.querySelector("a[role=menuitem]")?.getAttribute("href")).toBe(
      `mailto:${EMAIL}?subject=Two%20%26%20more%3F`,
    );
  });

  it("copies only the address, and says when the browser refuses", async () => {
    const written: string[] = [];
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const said = [vi.spyOn(toast, "success"), vi.spyOn(toast, "error")];
    serve({ contact: contactFixture({ email: EMAIL }) });
    await openPanel();

    writeText.mockImplementation((text) => Promise.resolve(void written.push(text)));
    await pickCopy();
    writeText.mockRejectedValue(new DOMException("No", "NotAllowedError"));
    await pickCopy();

    expect(written).toEqual([EMAIL]);
    expect(said.map(({ mock }) => mock.calls.flat())).toEqual([
      ["Copied"],
      ["Your browser blocked copying."],
    ]);
  });

  it("shows the address of the site they shared beside the search for their own", async () => {
    const site = { email: "hello@orbit.example", url: "https://orbit.example/" };
    serve({ contact: contactFixture({ site }), contactSearch: "available" });
    await openPanel();
    expect(buttonNamed("Find email for Robin Orbit")).toBeDefined();

    click(buttonNamed("Email"));
    await pass(1);
    expect(shownText()).toContain("hello@orbit.exampleFrom the site they shared, orbit.example");
  });

  it("takes a company for an unknown author, and sends no other detail", async () => {
    serve(UNKNOWN);
    answers.contact = () => shownLead(UNKNOWN);
    await openPanel();
    click(buttonNamed("We know too little to search. Add details."));
    typeInto(labelledInput("Company"), "Orbit");
    await submit(labelledInput("Company"));
    expect(contactCalls).toEqual([{ body: { company: "Orbit" }, method: "PATCH" }]);
  });

  it("fills in a profile from the person's bio for the reader to check, and saves it", async () => {
    const linkedinUrl = "https://linkedin.com/in/robin-orbit";
    const served = serve({
      ...FROM_REDDIT,
      contact: contactFixture({ suggestedProfileUrl: linkedinUrl }),
    });
    answers.contact = () => served;
    await openPanel();

    click(buttonNamed("Edit details"));
    expect(labelledInput("LinkedIn profile").value).toBe("");
    press("Escape");
    await pass(1);

    click(buttonNamed("Reddit doesn't show who this is. Add details."));
    const profile = labelledInput("LinkedIn profile");
    expect(document.activeElement).toBe(profile);
    expect(profile.value).toBe("linkedin.com/in/robin-orbit");
    expect(shownText()).toContain("From their bio. Check that it's them.");
    await submit(profile);
    expect(contactCalls).toEqual([{ body: { linkedinUrl }, method: "PATCH" }]);
  });

  it("offers only a search for a person while just the company is known", async () => {
    serve({
      contact: contactFixture({ isCompanyOnly: true }),
      contactSearch: "available",
      hasPerson: false,
    });
    await openPanel();

    expect(buttonNamed("Find person at Orbit Studio")).toBeDefined();
    expect(document.querySelector("button[aria-label^=Edit]")).toBeNull();
  });

  it("lets an email typed for a company be corrected and cleared again", async () => {
    const nobody: Partial<LeadDetailsDto> = {
      contact: contactFixture({ isCompanyOnly: true }),
      contactSearch: "not_found",
      hasPerson: false,
      name: "Orbit",
    };
    serve(nobody);
    await openPanel();

    answers.contact = () =>
      shownLead({
        ...nobody,
        contact: contactFixture({
          edited: { ...NOTHING_TYPED, email: EMAIL },
          email: EMAIL,
          isCompanyOnly: true,
        }),
        contactSearch: null,
      });
    click(buttonNamed("Not found. No contact person found. Edit details."));
    typeInto(labelledInput("Email"), EMAIL);
    await submit(labelledInput("Email"));
    await pass(1);
    expect(document.activeElement).toBe(buttonNamed("Edit details"));

    answers.contact = () => shownLead(nobody);
    click(buttonNamed("Edit details"));
    expect(labelledInput("Email").value).toBe(EMAIL);
    typeInto(labelledInput("Email"), "");
    await submit(labelledInput("Email"));
    await pass(1);
    expect(contactCalls.at(-1)).toEqual({ body: { email: null }, method: "PATCH" });
    expect(buttonNamed("Not found. No contact person found. Edit details.")).toBeDefined();
    expect(document.querySelector("button[aria-label^=Edit]")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("[role=dialog]"));
  });

  it("keeps an edit when the opening answers after it", async () => {
    const { promise, resolve } = Promise.withResolvers<LeadDetailsDto>();
    serve({});
    answers.opened = () => promise;
    await openPanel();
    await pass(STAYED_MS);

    answers.contact = () => serve({ role: "Owner" });
    click(buttonNamed("Edit details"));
    typeInto(labelledInput("Position"), "Owner");
    await submit(labelledInput("Position"));
    resolve(shownLead({}));
    await pass(ANSWERED_MS);

    expect(shownText()).toContain("Owner @ Orbit Studio");
  });
});
