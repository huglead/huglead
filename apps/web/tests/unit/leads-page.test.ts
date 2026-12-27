// @vitest-environment happy-dom
import type { LeadDetailsDto, LeadListDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadsPage } from "../../src/components/leads/LeadsPage";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { buttonNamed, click, mount, typeInto, unmountAll } from "../support/dom";
import { leadDetailsFixture, previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const { listeners } = vi.hoisted(() => ({ listeners: new Set<() => void>() }));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (notify) => {
          listeners.add(notify);
          return () => listeners.delete(notify);
        },
        () => window.location.search,
      ),
    ),
}));

const CLEAR = "Clear search and filters";
const LEAD = previewLeadFixture({ status: "ready" });
const NO_LEADS = {
  new: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  meeting: 0,
  won: 0,
  rejected: 0,
  hidden: 0,
};
const EVERY_LEAD: LeadListDto = {
  activity: "watching",
  counts: { ...NO_LEADS, ready: 1 },
  leads: [LEAD],
  matching: { ...NO_LEADS, ready: 1 },
  page: 1,
  pageSize: 25,
  setupIssue: null,
  total: 1,
};
const NEXT_LEAD = previewLeadFixture({ id: "lead-2", name: "Sam Hollis", status: "ready" });
const NO_MATCH: LeadListDto = { ...EVERY_LEAD, leads: [], matching: NO_LEADS, total: 0 };
const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};
const FRAME: AppFrame = {
  attachTrigger: vi.fn(),
  collapsed: false,
  expanded: true,
  toggle: vi.fn(),
  toggleShortcut: undefined,
};

function settle(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function emptyTitle(): string | undefined {
  return document.querySelector("h4")?.textContent;
}

async function openPage(search: string, answers: Parameters<typeof createProductApi>[1]) {
  window.history.replaceState(null, "", `/acme?${search}`);
  const api = createProductApi(productFixture(), answers);
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(LeadsPage),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, page)));
  await settle();
}

async function openWithoutMatch() {
  const everyLead = Promise.withResolvers<LeadListDto>();
  await openPage("q=zzz", {
    "GET leads": async (_body, search) => (search.has("q") ? NO_MATCH : everyLead.promise),
  });
  expect(emptyTitle()).toBe("No leads match");

  return {
    answer: async () => {
      everyLead.resolve(EVERY_LEAD);
      await settle();
    },
  };
}

function shownNames(): (string | undefined)[] {
  return [...document.querySelectorAll("[role=rowgroup] [role=row]")].map(
    (row) => row.querySelector("a")?.textContent,
  );
}

async function pickStatus(from: string, to: string): Promise<void> {
  click(buttonNamed(`Status: ${from}`));
  await settle();
  const option = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(
    ({ textContent }) => textContent === to,
  );
  act(() => option?.click());
  await settle();
}

beforeEach(() => {
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...input) => {
      original(...input);
      queueMicrotask(() => listeners.forEach((notify) => notify()));
    });
  }
});

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe("clearing a search without results", () => {
  it("never says there are no leads while the list is on its way", async () => {
    const { answer } = await openWithoutMatch();

    click(buttonNamed(CLEAR));
    await settle();

    expect(window.location.search).toBe("");
    expect(emptyTitle()).toBe("No leads match");

    await answer();

    expect(emptyTitle()).toBeUndefined();
    expect(document.querySelector("[role=table]")?.textContent).toContain(LEAD.name);
  });

  it("keeps the keyboard at the list, also once the leads are there", async () => {
    const { answer } = await openWithoutMatch();

    click(buttonNamed(CLEAR));
    await answer();

    const list = document.querySelector("[role=table]");
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(list)).toBe(true);
  });
});

describe("picking the status of a lead in the list", () => {
  it("shows it at once, and keeps the row in its place when the list drops the lead", async () => {
    const saved = Promise.withResolvers<LeadDetailsDto>();
    let isSaved = false;
    await openPage("status=ready", {
      "GET leads": async () => ({
        ...EVERY_LEAD,
        leads: isSaved ? [NEXT_LEAD] : [LEAD, NEXT_LEAD],
      }),
      "PUT status": async () => saved.promise,
    });
    click(buttonNamed("Status: Ready"));
    await settle();
    expect(document.querySelector("[aria-checked=true]")?.textContent).toBe("Ready");
    click(buttonNamed("Status: Ready"));
    await settle();

    await pickStatus("Ready", "Contacted");
    expect(buttonNamed("Status: Contacted").className).toContain("opacity-60");

    isSaved = true;
    saved.resolve(leadDetailsFixture({ status: "contacted" }));
    await settle();

    expect(buttonNamed("Status: Contacted").className).not.toContain("opacity-60");
    expect(shownNames()).toEqual([LEAD.name, NEXT_LEAD.name]);
  });

  it("asks why after Rejected, takes the founder's own words, and forgets them on Ready", async () => {
    const rejected = leadDetailsFixture({ status: "rejected" });
    const bodies: unknown[] = [];
    let isRejected = false;
    await openPage("status=ready", {
      "GET leads": async () => ({ ...EVERY_LEAD, leads: isRejected ? [NEXT_LEAD] : [LEAD] }),
      "PUT rejection": async (body) => {
        bodies.push(body);
        return { ...rejected, rejectionReason: "A student" };
      },
      "PUT status": async (body) => {
        bodies.push(body);
        isRejected = !isRejected;
        return isRejected ? rejected : leadDetailsFixture();
      },
    });

    await pickStatus("Ready", "Rejected");
    expect(buttonNamed("Not the right role").getAttribute("aria-pressed")).toBe("false");
    click(buttonNamed("Other"));
    typeInto(document.querySelector("textarea") ?? expect.fail("No text field"), "A student");
    click(buttonNamed("Save"));
    await settle();

    expect(buttonNamed("Other").getAttribute("aria-pressed")).toBe("true");
    expect(shownNames()).toContain(LEAD.name);

    await pickStatus("Rejected", "Ready");

    expect(bodies).toEqual([
      { status: "rejected" },
      { note: "A student", reason: "other" },
      { status: "ready" },
    ]);
    expect(document.body.textContent).not.toContain("Not the right role");
  });

  it("puts the old status back and says so when it could not be saved", async () => {
    await openPage("", {
      "GET leads": async () => EVERY_LEAD,
      "PUT status": async () => undefined,
    });

    await pickStatus("Ready", "Won");

    expect(shownNames()).toEqual([LEAD.name]);
    expect(buttonNamed("Status: Ready")).toBeDefined();
    expect(toast.error).toHaveBeenCalledWith("Couldn't change the status. Please try again.");
  });

  it.each(["new", "hidden"] as const)("offers no status for a lead that is %s", async (status) => {
    await openPage("", {
      "GET leads": async () => ({ ...EVERY_LEAD, leads: [{ ...LEAD, status }] }),
    });

    expect(document.querySelector("[aria-haspopup=menu]")).toBeNull();
  });
});
