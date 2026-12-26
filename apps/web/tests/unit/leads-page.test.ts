// @vitest-environment happy-dom
import type { LeadListDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadsPage } from "../../src/components/leads/LeadsPage";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";
import { previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const { listeners } = vi.hoisted(() => ({ listeners: new Set<() => void>() }));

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

async function openWithoutMatch() {
  const everyLead = Promise.withResolvers<LeadListDto>();
  window.history.replaceState(null, "", "/acme?q=zzz");
  const api = createProductApi(productFixture(), {
    "GET leads": async (_body, search) => (search.has("q") ? NO_MATCH : everyLead.promise),
  });
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(LeadsPage),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, page)));
  await settle();
  expect(emptyTitle()).toBe("No leads match");

  return {
    answer: async () => {
      everyLead.resolve(EVERY_LEAD);
      await settle();
    },
  };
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
