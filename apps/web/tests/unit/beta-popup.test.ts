// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { LeadUsageDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, click, mount, press, unmountAll } from "../support/dom";
import { restartInStage, type Stage } from "../support/launch-stage";
import { refusal } from "../support/product-api";

const { clientEnv } = vi.hoisted(() => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test", NEXT_PUBLIC_APP_URL: "" },
}));

vi.mock("../../src/env/client", () => ({ clientEnv }));

vi.mock("next/navigation", () => ({ usePathname: () => "/acme" }));

type Usage = () => Promise<LeadUsageDto | Response>;

const WELCOME = "500 leads on us";
const END = "You've reached the end of the beta";
const START = "Start finding leads";
const OWN_APP_URL = "https://huglead.com";
const SELF_HOSTED_APP_URL = "https://leads.acme.example";
const AT_LIMIT: LeadUsageDto = { found: 500, license: null, limit: 500 };
const EXPIRED: LeadUsageDto["license"] = { status: "expired", expiresOn: "2027-03-01" };
const INVALID: LeadUsageDto["license"] = { status: "invalid", expiresOn: null };
const EMAIL_US = "Email us for a license";
const EMAIL_LINK = [EMAIL_US, "mailto:hello@huglead.com?subject=Huglead%20license"];
const SETTLED_AFTER_ANSWERS = 12;

function found(leads: number): Usage {
  return () => Promise.resolve({ found: leads, license: null, limit: 500 });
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

function dialogLinks(): (string | null)[][] {
  return [...(openDialog()?.querySelectorAll("a") ?? [])].map((link) => [
    link.textContent,
    link.getAttribute("href"),
  ]);
}

function rowText(selector = "button"): string | undefined {
  return [...document.querySelectorAll(selector)]
    .map(({ textContent }) => textContent)
    .find((text) => text.startsWith("Beta"));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  clientEnv.NEXT_PUBLIC_APP_URL = OWN_APP_URL;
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
  it("shows where the welcome was closed, and leads to the code only", async () => {
    await loadPage(found(499));
    click(buttonNamed(START));
    await settle();

    await loadPage(found(500));
    expect(title()).toBe(END);
    expect(dialogLinks()).toEqual([["View on GitHub", "https://github.com/huglead/huglead"]]);
    expect(linkTo("View on GitHub")?.target).toBe("_blank");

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
    let usage: LeadUsageDto = { found: 499, license: null, limit: 500 };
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

describe("an installation without a lead limit", () => {
  it("shows no popup, and a row without a count that opens nothing", async () => {
    await loadPage(() => Promise.resolve({ found: 501, license: null, limit: null }));

    expect(openDialog()).toBeNull();
    expect(rowText()).toBeUndefined();
    expect(rowText("div")).toBe("Beta");
  });
});

describe("a self-hosted installation without a license key that counts", () => {
  beforeEach(() => {
    clientEnv.NEXT_PUBLIC_APP_URL = SELF_HOSTED_APP_URL;
  });

  it.each<[string, Usage, string]>([
    ["leads are left", found(132), "Beta132 of 500 leads"],
    [
      "the usage can't be read",
      () => Promise.resolve(refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND)),
      "Beta",
    ],
  ])("welcomes nobody while %s", async (_case, usage, row) => {
    await loadPage(usage);

    expect(openDialog()).toBeNull();
    expect(rowText()).toBeUndefined();
    expect(rowText("div")).toBe(row);
    expect(linkTo(EMAIL_US)).toBeUndefined();
  });

  it.each<[string, LeadUsageDto["license"], string | null]>([
    ["there is no key", null, null],
    ["the key has expired", EXPIRED, "Your license key expired on March 1, 2027."],
    ["the key isn't valid", INVALID, "The key in LICENSE_KEY isn't valid."],
  ])("says at the limit that a license key lifts it, when %s", async (_case, license, reason) => {
    await loadPage(() => Promise.resolve({ ...AT_LIMIT, license }));

    expect(title()).toBe("This account has reached 500 leads");
    expect(dialogText()).toContain("It goes into LICENSE_KEY on your api.");
    expect(
      /Your license key expired on.*?\.|The key in.*?\./u.exec(dialogText())?.[0] ?? null,
    ).toBe(reason);
    expect(dialogText()).not.toMatch(/beta|launch/iu);
    expect(dialogLinks()).toEqual([EMAIL_LINK]);
    expect(document.body.textContent).toContain(
      "This account has reached 500 leads, so Huglead has stopped looking for new ones.",
    );
    expect(document.body.textContent).not.toContain("this account finds up to");

    click(buttonNamed("Close"));
    await settle();
    click(buttonNamed("Beta500 of 500 leads"));
    await settle();
    expect(title()).toBe("This account has reached 500 leads");
  });

  it("counts the leads that an expired key found beyond the limit", async () => {
    await loadPage(() => Promise.resolve({ found: 1536, license: EXPIRED, limit: 500 }));

    expect(title()).toBe("This account has reached 500 leads");
    expect(rowText()).toBe("Beta1,536 leads, limit 500");
  });
});

describe("the note about a refused license key", () => {
  it.each<[string, string, LeadUsageDto["license"], string]>([
    [
      "invalid",
      SELF_HOSTED_APP_URL,
      INVALID,
      "The key in LICENSE_KEY isn't valid. Without a valid one, this account finds up to 500 leads.",
    ],
    [
      "expired",
      "http://localhost:26440",
      EXPIRED,
      "Your license key expired on March 1, 2027. Without a valid one, this account finds up to 500 leads.",
    ],
  ])("shows an %s key at %s before the limit is reached", async (_case, appUrl, license, note) => {
    clientEnv.NEXT_PUBLIC_APP_URL = appUrl;
    await loadPage(() => Promise.resolve({ found: 132, license, limit: 500 }));

    expect(document.body.textContent).toContain(note);
    expect(linkTo(EMAIL_US)?.getAttribute("href")).toBe(
      "mailto:hello@huglead.com?subject=Huglead%20license",
    );
  });

  it.each<[string, Usage, Stage]>([
    ["there is no key", found(132), "beta"],
    ["the key is valid", () => Promise.resolve({ found: 132, license: null, limit: null }), "beta"],
    [
      "the beta is over",
      () => Promise.resolve({ found: 132, license: INVALID, limit: 500 }),
      "paid",
    ],
  ])("doesn't show when %s", async (_case, usage, stage) => {
    await loadPage(usage, stage);

    expect(linkTo(EMAIL_US)).toBeUndefined();
  });
});

describe("after the beta", () => {
  it("shows no popup and no row", async () => {
    await loadPage(found(500), "paid");

    expect(openDialog()).toBeNull();
    expect(rowText()).toBeUndefined();
  });
});
