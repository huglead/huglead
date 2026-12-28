// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import { createElement, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStep } from "../../src/components/auth/AuthStep";
import { LivingRangeBackdrop } from "../../src/components/living-range/LivingRangeBackdrop";
import type { SceneOptions } from "../../src/components/living-range/open-scene";
import { type Scene, SceneKeeper } from "../../src/components/living-range/scene-keeper";
import type { SceneStep, SceneTheme } from "../../src/components/living-range/steps";
import { reportError } from "../../src/lib/error-reporting";
import { buttonNamed, click, mount, unmountAll, wait } from "../support/dom";

vi.mock("../../src/lib/error-reporting");
vi.mock("next/navigation", () => ({ usePathname: () => "/login" }));

const scenes = vi.hoisted((): FakeScene[] => []);

vi.mock("../../src/components/living-range/open-scene", () => ({
  openScene: (options: SceneOptions) => new FakeScene(options),
}));

class FakeScene implements Scene {
  public destroyed = false;
  public readonly hosts: Element[] = [];
  public readonly options: SceneOptions;
  public readonly steps: SceneStep[] = [];
  public readonly themes: SceneTheme[] = [];

  public constructor(options: SceneOptions) {
    this.options = options;
    scenes.push(this);
  }

  public destroy(): void {
    this.destroyed = true;
  }

  public mount(host: Element): void {
    this.hosts.push(host);
  }

  public setStep(step: SceneStep): void {
    this.steps.push(step);
  }

  public setTheme(theme: SceneTheme): void {
    this.themes.push(theme);
  }
}

const idle: (() => void)[] = [];

let asked = 0;
let readyState: DocumentReadyState = "complete";

function keep(): SceneKeeper {
  return new SceneKeeper(() => {
    asked += 1;
    return Promise.resolve((options) => new FakeScene(options));
  });
}

async function becomeIdle(): Promise<void> {
  idle.splice(0).forEach((callback) => callback());
  await wait(0);
}

function finishLoading(): void {
  readyState = "complete";
  window.dispatchEvent(new Event("load"));
}

function onlyScene(): FakeScene {
  const [scene, ...others] = scenes;

  expect(others).toEqual([]);

  if (scene === undefined) {
    throw new Error("No scene was opened");
  }

  return scene;
}

beforeEach(() => {
  vi.useFakeTimers();
  asked = 0;
  idle.length = 0;
  scenes.length = 0;
  readyState = "complete";
  vi.spyOn(document, "readyState", "get").mockImplementation(() => readyState);
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => idle.push(callback));
  vi.stubGlobal("cancelIdleCallback", (id: number) => {
    idle.splice(id - 1, 1);
  });
});

afterEach(async () => {
  unmountAll();
  await wait(time.TEN_SECONDS);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SceneKeeper", () => {
  it("asks for the scene only once the page has loaded and is idle", async () => {
    readyState = "interactive";
    const keeper = keep();
    keeper.enter(document.createElement("div"));
    keeper.show("login");

    await becomeIdle();
    expect(asked).toBe(0);

    finishLoading();
    await wait(0);
    expect(asked).toBe(0);

    await becomeIdle();
    expect(asked).toBe(1);
    expect(onlyScene().options.step).toBe("login");
  });

  it("asks for nothing when the page is left before that", async () => {
    readyState = "interactive";
    const [first, second] = [document.createElement("div"), document.createElement("div")];
    const keeper = keep();

    keeper.enter(first);
    keeper.show("login");
    keeper.leave(first);
    finishLoading();
    await becomeIdle();

    keeper.enter(second);
    keeper.leave(second);
    await becomeIdle();

    expect(asked).toBe(0);
  });

  it("moves one scene from page to page and destroys it 5 s after the last one", async () => {
    const [login, signup] = [document.createElement("div"), document.createElement("div")];
    const keeper = keep();
    keeper.enter(login);
    keeper.show("login");
    await becomeIdle();

    keeper.leave(login);
    await wait(time.FIVE_SECONDS - 1);
    keeper.enter(signup);
    keeper.show("auth");
    await becomeIdle();

    const scene = onlyScene();
    expect(scene.hosts).toEqual([login, signup]);
    expect(scene.steps).toEqual(["auth"]);

    keeper.leave(signup);
    await wait(time.FIVE_SECONDS - 1);
    expect(scene.destroyed).toBe(false);

    await wait(1);
    expect(scene.destroyed).toBe(true);
  });

  it("keeps the light while a page doesn't know its step", async () => {
    const [known, unknown] = [document.createElement("div"), document.createElement("div")];
    const keeper = keep();
    keeper.enter(known);
    keeper.show(null);
    await becomeIdle();
    expect(asked).toBe(0);

    keeper.show("goals");
    await becomeIdle();
    keeper.leave(known);
    keeper.enter(unknown);
    keeper.show(null);

    expect(onlyScene().options.step).toBe("goals");
    expect(onlyScene().steps).toEqual([]);
  });

  it.each([
    ["a click", new Event("pointerdown")],
    ["a key", new Event("keydown")],
    ["a focused field", new Event("focusin")],
  ])("tells the scene about %s that came before it", async (_, answer) => {
    const keeper = keep();
    keeper.enter(document.createElement("div"));
    keeper.show("login");
    window.dispatchEvent(answer);
    await becomeIdle();

    expect(onlyScene().options.answered).toBe(true);
  });

  it("counts the wait for the sunrise from when the log in page was first in view", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const keeper = keep();
    keeper.enter(document.createElement("div"));
    keeper.show("login");
    await wait(time.ONE_MINUTE);

    visibility.mockReturnValue("visible");
    const seenAt = performance.now();
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(time.ONE_SECOND);
    await becomeIdle();

    expect(onlyScene().options).toMatchObject({ answered: false, seenAt });
  });

  it("reports a module that doesn't arrive and doesn't ask for it again", async () => {
    const missing = new Error("Loading chunk failed");
    const loadScene = vi.fn(() => Promise.reject(missing));
    const keeper = new SceneKeeper(loadScene);
    const onText = vi.fn();
    keeper.followText(onText);
    keeper.enter(document.createElement("div"));
    keeper.show("login");
    await becomeIdle();
    keeper.show("auth");
    await becomeIdle();

    expect(loadScene).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(missing, expect.anything());
    expect(onText.mock.calls).toEqual([[null]]);
  });
});

describe("LivingRangeBackdrop", () => {
  function Pages() {
    const [page, setPage] = useState("log in");
    const link = (name: string) =>
      createElement("button", { key: name, onClick: () => setPage(name) }, name);
    const links = [link("sign up"), link("skeleton"), link("app")];

    if (page === "app") {
      return links;
    }

    const step = createElement(AuthStep, {
      autoFocus: false,
      children: links,
      stepKey: page === "log in" ? "login-choice" : "signup-choice",
    });

    return createElement(LivingRangeBackdrop, {
      children: page === "skeleton" ? links : step,
      key: page,
      step: null,
    });
  }

  it("keeps one scene in StrictMode, and its light on a page without a step, until the app has been open for 5 s", async () => {
    mount(createElement(StrictMode, null, createElement(Pages)));
    await becomeIdle();
    await vi.waitFor(() => expect(scenes).toHaveLength(1));
    const scene = onlyScene();
    expect(scene.options.step).toBe("login");

    click(buttonNamed("sign up"));
    await becomeIdle();
    expect(onlyScene().steps.at(-1)).toBe("auth");
    expect(scene.hosts.at(-1)?.isConnected).toBe(true);
    expect(scene.hosts.at(-1)).not.toBe(scene.hosts[0]);

    click(buttonNamed("skeleton"));
    await becomeIdle();
    expect(scene.hosts.at(-1)?.isConnected).toBe(true);
    expect(scene.steps.at(-1)).toBe("auth");

    click(buttonNamed("app"));
    await wait(time.FIVE_SECONDS - 1);
    expect(scene.destroyed).toBe(false);
    await wait(1);
    expect(scene.destroyed).toBe(true);
    expect(scenes).toHaveLength(1);
  });

  it("dresses the text the way the scene asks, on the next page too, until the scene is gone", async () => {
    mount(createElement(Pages));
    await becomeIdle();
    await vi.waitFor(() => expect(scenes).toHaveLength(1));
    const scene = onlyScene();
    const look = (name: string) =>
      scene.hosts.at(-1)?.parentElement?.style.getPropertyValue(`--scene-${name}`);
    expect(look("ink-sky")).toBe("");

    scene.options.onText?.({
      ground: { halo: 0, ink: "dark" },
      sky: { halo: 0.5, ink: "light" },
      top: { halo: 0, ink: "light" },
    });
    click(buttonNamed("sign up"));

    expect(look("ink-ground")).toContain("ink-dark");
    expect(look("halo-ground")).toBe("transparent");
    expect(look("ink-sky")).toContain("ink-light");
    expect(look("halo-sky")).toMatch(/shade.* 50%/);

    scene.options.onText?.({
      ground: { halo: 0, ink: "dark" },
      sky: { halo: 0.5, ink: "dark" },
      top: { halo: 0.2, ink: "light" },
    });
    expect(look("ink-sky")).toContain("ink-dark");
    expect(look("halo-sky")).toMatch(/glow.* 50%/);
    expect(look("halo-top")).toMatch(/shade.* 20%/);
  });
});
