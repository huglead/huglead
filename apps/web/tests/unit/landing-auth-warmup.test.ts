// @vitest-environment happy-dom
import { routes } from "@huglead/shared/constants";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LandingAuthWarmup } from "../../src/components/landing/LandingAuthWarmup";
import { sceneKeeper } from "../../src/components/living-range/scene-keeper";
import { reportError } from "../../src/lib/error-reporting";
import { mount, unmountAll } from "../support/dom";

vi.mock("../../src/lib/analytics", () => ({ captureAnalyticsEvent: vi.fn() }));
vi.mock("../../src/lib/error-reporting");
vi.mock("../../src/components/living-range/scene-keeper", () => ({
  sceneKeeper: {
    warm: vi.fn(() => Promise.resolve()),
    warmFirstStill: vi.fn(() => Promise.resolve()),
  },
}));

const warm = vi.mocked(sceneKeeper.warm);
const warmFirst = vi.mocked(sceneKeeper.warmFirstStill);
const loadFont = vi.fn((_: string) => Promise.resolve([]));

function idleAtOnce(): void {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
    callback();

    return 1;
  });
  vi.stubGlobal("cancelIdleCallback", vi.fn());
}

function pointAt(href: string, type: string): void {
  const link = document.createElement("a");
  const label = document.createElement("span");

  link.href = href;
  link.append(label);
  document.body.append(link);
  label.dispatchEvent(new Event(type, { bubbles: true }));
}

function signupForm(): HTMLInputElement {
  const form = document.createElement("form");
  const input = document.createElement("input");

  form.action = routes.signup;
  form.append(input);
  document.body.append(form);

  return input;
}

function moveTo(section: HTMLElement, top: number): void {
  vi.spyOn(section, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 400));
}

function sectionAt(top: number): HTMLElement {
  const section = document.createElement("section");

  moveTo(section, top);

  return section;
}

function unseenSections(): Element[] {
  return [...document.querySelectorAll("[data-unseen]")];
}

beforeEach(() => {
  warm.mockClear();
  warmFirst.mockClear();
  loadFont.mockClear();
  vi.mocked(reportError).mockClear();
  document.body.style.fontFamily = '"Geist", "Geist Fallback", sans-serif';
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: loadFont } });
});

afterEach(() => {
  unmountAll();
  Reflect.deleteProperty(document, "fonts");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("LandingAuthWarmup", () => {
  it.each([
    [routes.signup, "pointerover"],
    [routes.login, "pointerdown"],
    [routes.signup, "focusin"],
  ])(
    "warms the scene and the heading font up once for a visitor headed to %s (%s)",
    async (href, type) => {
      mount(createElement(LandingAuthWarmup));
      pointAt(routes.changelog, type);
      pointAt(href, type);
      pointAt(href, type);
      await vi.waitFor(() => expect(warm).toHaveBeenCalled());

      expect(warm).toHaveBeenCalledOnce();
      expect(loadFont).toHaveBeenCalledExactlyOnceWith("600 1em Geist");
      expect(reportError).not.toHaveBeenCalled();
    },
  );

  it.each(["focusin", "pointerover"])(
    "warms up for a visitor who turns to a form that leads to sign-up (%s)",
    async (type) => {
      mount(createElement(LandingAuthWarmup));
      signupForm().dispatchEvent(new Event(type, { bubbles: true }));
      await vi.waitFor(() => expect(warm).toHaveBeenCalled());

      expect(warm).toHaveBeenCalledOnce();
      expect(loadFont).toHaveBeenCalledOnce();
    },
  );

  it("marks the sections far from the screen when a form leaves for sign-up, not on a click in it", () => {
    const main = document.createElement("main");
    const [far, seen] = [sectionAt(1000), sectionAt(300)];

    vi.stubGlobal("innerHeight", 800);
    main.append(far, seen);
    document.body.append(main);
    mount(createElement(LandingAuthWarmup));
    const input = signupForm();

    input.dispatchEvent(new Event("click", { bubbles: true }));
    expect(unseenSections()).toEqual([]);

    input.form?.dispatchEvent(new Event("submit", { bubbles: true }));
    expect(unseenSections()).toEqual([far]);
  });

  it("warms the scene up even when the heading font doesn't load", async () => {
    const missing = new DOMException("A network error occurred.", "NetworkError");
    loadFont.mockRejectedValueOnce(missing);
    mount(createElement(LandingAuthWarmup));
    pointAt(routes.signup, "pointerover");
    await vi.waitFor(() => expect(warm).toHaveBeenCalled());

    expect(vi.mocked(reportError).mock.calls).toEqual([
      [missing, { tags: { optional_widget: "auth-heading-font" } }],
    ]);
  });

  it("marks the sections far from the screen, afresh on every click that leads to auth", () => {
    const main = document.createElement("main");
    const [far, near, seen] = [sectionAt(1000), sectionAt(850), sectionAt(300)];

    vi.stubGlobal("innerHeight", 800);
    main.append(far, near, seen);
    document.body.append(main);
    mount(createElement(LandingAuthWarmup));

    pointAt(routes.changelog, "click");
    expect(unseenSections()).toEqual([]);

    pointAt(routes.signup, "click");
    expect(unseenSections()).toEqual([far]);

    moveTo(far, 300);
    moveTo(seen, -600);
    pointAt(routes.login, "click");
    expect(unseenSections()).toEqual([seen]);
  });

  it("shows a section again that the visitor scrolls to while the auth page still loads", () => {
    const main = document.createElement("main");
    const section = sectionAt(1000);

    vi.stubGlobal("innerHeight", 800);
    main.append(section);
    document.body.append(main);
    mount(createElement(LandingAuthWarmup));
    pointAt(routes.signup, "click");
    expect(unseenSections()).toEqual([section]);

    moveTo(section, 300);
    document.dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(unseenSections()).toEqual([]);
  });

  it("fetches the picture sign-up opens with once the page has loaded, before anyone turns to it", async () => {
    idleAtOnce();
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    mount(createElement(LandingAuthWarmup));
    await vi.dynamicImportSettled();
    expect(warmFirst).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(warmFirst).toHaveBeenCalled());

    expect(warmFirst).toHaveBeenCalledExactlyOnceWith("light");
    expect(warm).not.toHaveBeenCalled();
  });

  it("downloads nothing early for a visitor who saves data", async () => {
    idleAtOnce();
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    mount(createElement(LandingAuthWarmup));
    pointAt(routes.signup, "pointerover");
    await vi.dynamicImportSettled();

    expect(warmFirst).not.toHaveBeenCalled();
    expect(warm).not.toHaveBeenCalled();
    expect(loadFont).not.toHaveBeenCalled();
  });
});
