// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { LeadUsageDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, click, mount, press, unmountAll } from "../support/dom";
import { restartInStage, type Stage } from "../support/launch-stage";
import { refusal } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/acme" }));

type Usage = () => Promise<LeadUsageDto | Response>;

const WELCOME = "500 leads on us";
const END = "You've reached the end of the beta";
const START = "Start finding leads";
const AT_LIMIT: LeadUsageDto = { found: 500, limit: 500 };
const SETTLED_AFTER_ANSWERS = 12;

function found(leads: number): Usage {
  return () => Promise.resolve({ found: leads, limit: 500 });
}

async function settle(): Promise<void> {
  for (let answered = 0; answered < SETTLED_AFTER_ANSWERS; answered += 1) {
    await act(() => vi.advanceTimersByTimeAsync(time.ONE_SECOND));
  }
}

async function loadPage(usage: Usage, stage: Stage = "beta"): Promise<void> {
  unmountAll();
  restartInStage(stage);
  const { BetaPopup } = await import("../../src/components/beta/BetaPopup");
  const { OrganizationAccessBanner } =
    await import("../../src/components/organizations/OrganizationAccessBanner");
  const { SidebarBetaRow } = await import("../../src/components/shell/SidebarBetaRow");
  const { ActiveOrganizationProvider } =
    await import("../../src/providers/ActiveOrganizationProvider");
  const { createProductApi, ORGANIZATION_ID } = await import("../support/product-api");
  const organization: OrganizationDto = {
    accessState: "normal",
    createdAt: "2026-01-01T00:00:00.000Z",
    id: ORGANIZATION_ID,
    logoUrl: null,
    name: "Acme",
    onboardingRequired: false,
    slug: "acme",
    viewerRole: "member",
  };
  const api = createProductApi(null, { "GET lead-usage": usage });
  const page = createElement(
    ActiveOrganizationProvider,
    { children: null, organization },
    createElement(SidebarBetaRow, { organizationId: ORGANIZATION_ID }),
    createElement(OrganizationAccessBanner),
    createElement(BetaPopup, { organizationId: ORGANIZATION_ID }),
  );
  mount(createElement(api.Provider, null, page));
  await settle();
}

function openDialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[role=presentation]:not([inert]) > [role=dialog]");
}

function title(): string | undefined {
  const labelledBy = openDialog()?.getAttribute("aria-labelledby") ?? "";
  return document.getElementById(labelledBy)?.textContent;
}

function dialogText(): string {
  return openDialog()?.textContent ?? "";
}

function linkTo(name: string): HTMLAnchorElement | undefined {
  return [...document.querySelectorAll("a")].find(({ textContent }) => textContent === name);
}

function rowText(): string | undefined {
  return [...document.querySelectorAll("button")]
    .map(({ textContent }) => textContent)
    .find((text) => text.startsWith("Beta"));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the welcome to the beta", () => {
  it.each<[string, () => void]>([
    ["its button", () => click(buttonNamed(START))],
    ["the cross", () => click(buttonNamed("Close"))],
    ["Escape", () => press("Escape")],
    ["a click outside", () => act(() => openDialog()?.parentElement?.click())],
  ])("stays closed in its tab after %s, and is back in a new tab", async (_case, close) => {
    await loadPage(found(132));
    expect(title()).toBe(WELCOME);

    close();
    await settle();
    expect(openDialog()).toBeNull();

    await loadPage(found(132));
    expect(openDialog()).toBeNull();

    sessionStorage.clear();
    await loadPage(found(132));
    expect(title()).toBe(WELCOME);
  });

  it("says how many leads were found, once there is one", async () => {
    await loadPage(found(1));
    expect(dialogText()).toContain("1 of 500 found so far");

    await loadPage(found(0));
    expect(title()).toBe(WELCOME);
    expect(dialogText()).not.toContain("found so far");
  });

  it("waits for the usage, and shows without a count when it can't be read", async () => {
    const usage = Promise.withResolvers<LeadUsageDto | Response>();
    await loadPage(() => usage.promise);
    expect(openDialog()).toBeNull();
    expect(rowText()).toBe("Beta");

    usage.resolve(refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND));
    await settle();

    expect(title()).toBe(WELCOME);
    expect(dialogText()).not.toContain("found so far");
    expect(rowText()).toBe("Beta");
  });

  it("stays open while a usage that can't be read is asked for again", async () => {
    const usage = vi.fn<Usage>(() =>
      Promise.resolve(refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND)),
    );
    await loadPage(usage);
    expect(title()).toBe(WELCOME);
    usage.mockClear();

    const unanswered = Promise.withResolvers<LeadUsageDto | Response>();
    usage.mockReturnValue(unanswered.promise);
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expect(usage).toHaveBeenCalledOnce();
    expect(title()).toBe(WELCOME);
  });

  it("opens again from the sidebar", async () => {
    await loadPage(found(132));
    click(buttonNamed(START));
    await settle();

    click(buttonNamed("Beta132 of 500 leads"));
    await settle();
    expect(title()).toBe(WELCOME);

    click(buttonNamed("Back to Huglead"));
    await settle();
    expect(openDialog()).toBeNull();
  });

  it("closes until the page is loaded again when the browser blocks session storage", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    });
    await loadPage(found(132));
    expect(title()).toBe(WELCOME);

    click(buttonNamed(START));
    await settle();
    expect(openDialog()).toBeNull();

    await loadPage(found(132));
    expect(title()).toBe(WELCOME);
  });
});

describe("the end of the beta", () => {
  it("shows where the welcome was closed, and leads to a license and the code", async () => {
    await loadPage(found(499));
    click(buttonNamed(START));
    await settle();

    await loadPage(found(500));
    expect(title()).toBe(END);
    expect(linkTo("Email us for a license")?.getAttribute("href")).toBe(
      "mailto:hello@huglead.com?subject=Huglead%20license",
    );
    expect(linkTo("View the code on GitHub")?.getAttribute("href")).toBe(
      "https://github.com/huglead/huglead",
    );
    expect(linkTo("View the code on GitHub")?.target).toBe("_blank");

    click(buttonNamed("Close"));
    await settle();
    expect(openDialog()).toBeNull();

    await loadPage(found(500));
    expect(openDialog()).toBeNull();

    click(buttonNamed("What now?"));
    await settle();
    expect(title()).toBe(END);
  });

  it("shows without a welcome first when the sidebar is pressed before the usage is known", async () => {
    const usage = Promise.withResolvers<LeadUsageDto | Response>();
    await loadPage(() => usage.promise);
    click(buttonNamed("Beta"));
    await settle();
    expect(openDialog()).toBeNull();

    usage.resolve(AT_LIMIT);
    await settle();
    expect(title()).toBe(END);
  });

  it("shows in the open app once the last lead was found", async () => {
    let usage: LeadUsageDto = { found: 499, limit: 500 };
    await loadPage(() => Promise.resolve(usage));
    click(buttonNamed(START));
    await settle();
    expect(openDialog()).toBeNull();

    usage = AT_LIMIT;
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expect(title()).toBe(END);
    expect(rowText()).toBe("Beta500 of 500 leads");
  });
});

describe("after the beta", () => {
  it("shows no popup and no row", async () => {
    await loadPage(found(500), "paid");

    expect(openDialog()).toBeNull();
    expect(rowText()).toBeUndefined();
  });
});
