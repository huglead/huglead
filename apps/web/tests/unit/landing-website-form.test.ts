// @vitest-environment happy-dom
import { analyticsEvents, routes } from "@huglead/shared/constants";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNDER_SM } from "../../src/components/landing/landing-media";
import { LandingWebsiteForm } from "../../src/components/landing/LandingWebsiteForm";
import { TO_AUTH_FROM_HERO_FIELD } from "../../src/components/layouts/to-auth.constant";
import { captureAnalyticsEvent } from "../../src/lib/analytics";
import { buttonNamed, click, inputNamed, mount, typeInto, unmountAll } from "../support/dom";

const { router } = vi.hoisted(() => ({ router: { prefetch: vi.fn(), push: vi.fn() } }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../../src/lib/analytics", () => ({ captureAnalyticsEvent: vi.fn() }));
vi.mock("../../src/lib/error-reporting");
vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_APP_URL: "https://huglead.test" },
}));

const NOTE = "No card needed.";

function openHero(): HTMLInputElement {
  mount(createElement(LandingWebsiteForm, { children: null, note: NOTE }));

  return inputNamed("Your website");
}

function leaveHero(): void {
  unmountAll();
  router.push.mockClear();
}

function send(): void {
  click(buttonNamed("Find my leads"));
}

function problem(): string | undefined {
  return document.querySelector("[role=alert]")?.textContent;
}

function openOnPhone(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((media) =>
    Object.assign(new EventTarget(), {
      addListener: vi.fn(),
      matches: media === UNDER_SM,
      media,
      onchange: null,
      removeListener: vi.fn(),
    }),
  );
}

function blockStorage(): void {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.location.hash = "";
});

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe("LandingWebsiteForm", () => {
  it("leaves for sign-up with the address, counts it once and never names the address", () => {
    typeInto(openHero(), "https://www.acme.example/pricing?ref=x");
    send();

    expect(router.push.mock.calls).toEqual([
      [
        `${routes.signup}?website=www.acme.example%2Fpricing`,
        { transitionTypes: TO_AUTH_FROM_HERO_FIELD },
      ],
    ]);
    expect(vi.mocked(captureAnalyticsEvent).mock.calls).toEqual([
      [analyticsEvents.ctaClicked, { cta: "sign_up", location: "landing_hero" }],
    ]);
  });

  it.each([
    ["", "Enter your website first"],
    ["acme", "This isn't a public website. Check the address."],
  ])("keeps %j on the page and says why until the next keystroke", (text, message) => {
    const input = openHero();
    typeInto(input, text);
    send();

    expect(problem()).toBe(message);
    expect(document.body.textContent).not.toContain(NOTE);
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")).toHaveProperty(
      "textContent",
      message,
    );
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(text);
    expect(router.push).not.toHaveBeenCalled();
    expect(captureAnalyticsEvent).not.toHaveBeenCalled();

    typeInto(input, `${text}a`);
    expect(problem()).toBeUndefined();
    expect(document.body.textContent).toContain(NOTE);
  });

  it("says why right under the field on a phone, once, and keeps the note", () => {
    openOnPhone();
    const input = openHero();
    send();

    const alerts = document.querySelectorAll("[role=alert]");
    expect(alerts).toHaveLength(1);
    expect(input.form?.nextElementSibling).toBe(alerts[0]);
    expect(problem()).toBe("Enter your website first");
    expect(input.getAttribute("aria-describedby")).toBe(alerts[0]?.id);
    expect(document.body.textContent).toContain(NOTE);
  });

  it("leaves the headline out of the form, so pointing at it isn't headed to sign-up", () => {
    const form = openHero().form;

    expect(form?.getAttribute("action")).toBe(routes.signup);
    expect(form?.contains(buttonNamed("Find my leads"))).toBe(true);
    expect(document.body.textContent).toContain("Find people asking for");
    expect(form?.textContent).not.toContain("Find people asking for");
  });

  it("shows the address again to a visitor who comes back, and focuses it for one who changes it", () => {
    typeInto(openHero(), "acme.example");
    send();
    leaveHero();

    const input = openHero();
    expect(input.value).toBe("acme.example");
    expect(document.activeElement).not.toBe(input);
    leaveHero();

    act(() => window.location.assign(routes.homeWebsite));
    const changed = openHero();
    expect(changed.value).toBe("acme.example");
    expect(document.activeElement).toBe(changed);
    expect(document.getElementById(new URL(window.location.href).hash.slice(1))).toBe(changed);
  });

  it("still carries the address when the browser blocks storage, and comes back empty", () => {
    blockStorage();
    typeInto(openHero(), "acme.example");
    send();
    expect(router.push).toHaveBeenCalledOnce();
    leaveHero();

    window.location.hash = "website";
    const input = openHero();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });
});
