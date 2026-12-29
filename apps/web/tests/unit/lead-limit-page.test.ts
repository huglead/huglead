// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { LeadListDto, LeadUsageDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadsPage } from "../../src/components/leads/LeadsPage";
import { OrganizationAccessBanner } from "../../src/components/organizations/OrganizationAccessBanner";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { WORKING_REFRESH_MS } from "../../src/lib/leads-view";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount, unmountAll } from "../support/dom";
import { CAMPAIGN, previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID, refusal } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

const { stage } = vi.hoisted(() => ({ stage: { launchStage: "beta" } }));

vi.mock("@huglead/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@huglead/shared/constants")>();

  return Object.defineProperty({ ...actual }, "launchStage", { get: () => stage.launchStage });
});

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const USED_UP =
  "This account has reached its limit of 500 people checked, so Huglead has stopped looking for new ones.";
const STOPPED =
  "The search has stopped, because this account has reached its limit of 500 people checked.";
const AT_LIMIT: LeadUsageDto = { found: 500, license: null, limit: 500 };
const SETTLED_AFTER_ANSWERS = 3;
const READ_LEADS = "GET leads";
const READ_USAGE = "GET lead-usage";
const READ_SENDING = "GET sending";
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
const EMPTY: LeadListDto = {
  activity: "watching",
  campaigns: [CAMPAIGN],
  counts: NO_LEADS,
  leads: [],
  matching: NO_LEADS,
  page: 1,
  pageSize: 25,
  setupIssue: null,
  total: 0,
};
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

async function settle(): Promise<void> {
  for (let answered = 0; answered < SETTLED_AFTER_ANSWERS; answered += 1) {
    await act(() => vi.advanceTimersByTimeAsync(time.ONE_SECOND));
  }
}

function renderPage(
  usage: () => LeadUsageDto | Response,
  list: Partial<LeadListDto> = {},
  search = "",
  listMs = 0,
) {
  window.history.replaceState(null, "", `/acme?${search}`);
  const api = createProductApi(productFixture(), {
    [READ_USAGE]: () => Promise.resolve(usage()),
    [READ_LEADS]: async () => {
      await new Promise((resolve) => setTimeout(resolve, listMs));
      return { ...EMPTY, ...list };
    },
    [READ_SENDING]: async () => ({ status: "off" }),
  });
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(LeadsPage),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, page)));

  return api;
}

async function openPage(...page: Parameters<typeof renderPage>) {
  const api = renderPage(...page);
  await settle();

  return api;
}

async function openBannerBeforeSetup(usage: LeadUsageDto, path: string): Promise<void> {
  const api = createProductApi(null, { [READ_USAGE]: () => Promise.resolve(usage) });
  const banner = createElement(ActiveOrganizationProvider, {
    children: createElement(OrganizationAccessBanner),
    organization: { ...ORGANIZATION, accessState: "restricted", onboardingRequired: true },
  });
  window.history.replaceState(null, "", path);
  mount(createElement(api.Provider, null, banner));
  await settle();
}

function pageText(): string {
  return document.body.textContent;
}

function emptyTitle(): string | undefined {
  return document.querySelector("h4")?.textContent;
}

function whatNow(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    ({ textContent }) => textContent === "What now?",
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  stage.launchStage = "beta";
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a page of an organization whose account used up the beta's leads", () => {
  it.each<[string, Partial<LeadListDto>]>([
    ["looked for new leads", { activity: "watching" }],
    ["ran its first searches", { activity: "searching" }],
    ["was reading the website", { activity: "reading_website" }],
    ["had a delayed setup", { activity: "reading_website", setupIssue: "delayed" }],
    ["waited for a description", { activity: "needs_description" }],
    ["had every campaign paused", { activity: "paused" }],
  ])("says that the search has stopped when Huglead %s", async (_case, list) => {
    await openPage(() => AT_LIMIT, list);

    expect(pageText()).toContain(USED_UP);
    expect(whatNow()).toBeDefined();
    expect(emptyTitle()).toBe("No new leads");
    expect(pageText()).toContain(STOPPED);
    expect(pageText()).not.toContain("Setup is taking longer");
  });

  it("keeps its leads, without a note about a delayed setup", async () => {
    const counts = { ...NO_LEADS, ready: 1 };
    await openPage(() => AT_LIMIT, {
      counts,
      leads: [LEAD],
      matching: counts,
      setupIssue: "delayed",
      total: 1,
    });

    expect(pageText()).toContain(USED_UP);
    expect(document.querySelector("[role=table]")?.textContent).toContain(LEAD.name);
    expect(pageText()).not.toContain("Setup is taking longer");
  });

  it.each([
    ["a search word", "q=zzz", "No leads match"],
    ["a status", "status=won", "No leads with this status"],
  ])("still explains %s without a match", async (_case, search, title) => {
    await openPage(() => AT_LIMIT, { counts: { ...NO_LEADS, ready: 1 } }, search);

    expect(emptyTitle()).toBe(title);
    expect(pageText()).not.toContain(STOPPED);
  });

  it("asks nobody to finish a setup that can't start a search", async () => {
    await openBannerBeforeSetup(AT_LIMIT, "/acme/settings");

    expect(pageText()).toContain(USED_UP);
    expect(pageText()).not.toContain("Finish setup");
  });
});

describe("a page of an organization that isn't set up, with a refused license key", () => {
  it.each([
    ["asks to finish the setup first", "/acme/settings", "Finish setup"],
    ["speaks of the key where the page itself is the setup", "/acme", "Email us for a license"],
  ])("%s", async (_case, path, action) => {
    const license = { status: "invalid", expiresOn: null } as const;
    await openBannerBeforeSetup({ found: 0, license, limit: 500 }, path);

    expect([...document.querySelectorAll("a")].map(({ textContent }) => textContent)).toEqual([
      action,
    ]);
  });
});

describe("a page of an organization that can find more leads", () => {
  it.each<[string, () => LeadUsageDto | Response]>([
    ["leads are left", () => ({ found: 499, license: null, limit: 500 })],
    ["there is no limit", () => ({ found: 501, license: null, limit: null })],
    ["the usage can't be read", () => refusal("Too many requests")],
  ])("says nothing about a limit when %s", async (_case, usage) => {
    await openPage(usage);

    expect(emptyTitle()).toBe("No new leads");
    expect(pageText()).toContain("Huglead keeps searching.");
    expect(whatNow()).toBeUndefined();
  });

  it("notices the limit when the window gets focus", async () => {
    let usage: LeadUsageDto = { found: 499, license: null, limit: 500 };
    await openPage(() => usage);
    expect(whatNow()).toBeUndefined();

    usage = AT_LIMIT;
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expect(whatNow()).toBeDefined();
  });

  it("notices the limit when the list refreshes", async () => {
    let usage: LeadUsageDto = { found: 499, license: null, limit: 500 };
    await openPage(() => usage, { activity: "searching" });
    expect(emptyTitle()).toBe("Looking for leads");
    expect(whatNow()).toBeUndefined();

    usage = AT_LIMIT;
    await act(() => vi.advanceTimersByTimeAsync(WORKING_REFRESH_MS));

    expect(whatNow()).toBeDefined();
    expect(emptyTitle()).toBe("No new leads");
  });

  it("asks for the usage once, after its own leads have loaded", async () => {
    const api = renderPage(() => AT_LIMIT, {}, "", time.ONE_MINUTE);
    await settle();
    expect(api.names()).toEqual([READ_LEADS]);

    await act(() => vi.advanceTimersByTimeAsync(time.ONE_MINUTE));
    await settle();

    expect(api.names().filter((name) => name === READ_USAGE)).toHaveLength(1);
    expect(whatNow()).toBeDefined();
  });

  it("doesn't even ask once the beta is over", async () => {
    stage.launchStage = "paid";
    const api = await openPage(() => AT_LIMIT);

    expect(api.names()).not.toContain(READ_USAGE);
    expect(whatNow()).toBeUndefined();
    expect(pageText()).toContain("Huglead keeps searching.");
  });
});
