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
  sceneKeeper: { warm: vi.fn(() => Promise.resolve()) },
}));

const warm = vi.mocked(sceneKeeper.warm);
const loadFont = vi.fn((_: string) => Promise.resolve([]));

function pointAt(href: string, type: string): void {
  const link = document.createElement("a");
  const label = document.createElement("span");

  link.href = href;
  link.append(label);
  document.body.append(link);
  label.dispatchEvent(new Event(type, { bubbles: true }));
}

beforeEach(() => {
  warm.mockClear();
  loadFont.mockClear();
  vi.mocked(reportError).mockClear();
  document.body.style.fontFamily = '"Geist", "Geist Fallback", sans-serif';
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: loadFont } });
});

afterEach(() => {
  unmountAll();
  Reflect.deleteProperty(document, "fonts");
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

  it("downloads nothing early for a visitor who saves data", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    mount(createElement(LandingAuthWarmup));
    pointAt(routes.signup, "pointerover");
    await vi.dynamicImportSettled();

    expect(warm).not.toHaveBeenCalled();
    expect(loadFont).not.toHaveBeenCalled();
  });
});
