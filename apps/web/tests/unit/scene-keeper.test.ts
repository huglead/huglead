// @vitest-environment happy-dom
import {
  analyticsEvents,
  routes,
  time,
  type LivingRangeViewedProperties,
} from "@huglead/shared/constants";
import { createElement, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStep } from "../../src/components/auth/AuthStep";
import { LivingRangeBackdrop } from "../../src/components/living-range/LivingRangeBackdrop";
import type { SceneText } from "../../src/components/living-range/crossing";
import type { SceneOptions } from "../../src/components/living-range/open-scene";
import {
  SceneKeeper,
  type OpenScene,
  type Scene,
  type SceneModule,
} from "../../src/components/living-range/scene-keeper";
import type { SceneStep, SceneTheme } from "../../src/components/living-range/steps";
import { captureAnalyticsEvent } from "../../src/lib/analytics";
import { reportError } from "../../src/lib/error-reporting";
import { buttonNamed, click, mount, unmountAll, wait } from "../support/dom";

vi.mock("../../src/lib/analytics", () => ({ captureAnalyticsEvent: vi.fn() }));
vi.mock("../../src/lib/error-reporting");
vi.mock("next/navigation", () => ({ usePathname: () => address.pathname }));

const address = vi.hoisted(() => ({ pathname: "" }));
const scenes = vi.hoisted((): FakeScene[] => []);

vi.mock("../../src/components/living-range/open-scene", () => ({
  openScene: (options: SceneOptions) => new FakeScene(options),
  warmStills: () => Promise.resolve(),
}));

vi.mock("../../src/components/living-range/warm-stills", () => ({
  warmFirstStill: () => Promise.resolve(new Image()),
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

type SceneCall = "constructor" | keyof Scene;

const broken = new Set<SceneCall>();

function breakAt(call: SceneCall): void {
  if (broken.has(call)) {
    throw new Error(`${call} broke`);
  }
}

class BreakableScene extends FakeScene {
  private readonly canvas = document.createElement("canvas");

  public constructor(options: SceneOptions) {
    super(options);
    breakAt("constructor");
  }

  public override destroy(): void {
    breakAt("destroy");
    super.destroy();
    this.canvas.remove();
  }

  public override mount(host: Element): void {
    super.mount(host);
    host.append(this.canvas);
    this.options.onText?.(ON_THE_SCENE);
    breakAt("mount");
  }

  public override setStep(step: SceneStep): void {
    super.setStep(step);
    breakAt("setStep");
  }

  public override setTheme(theme: SceneTheme): void {
    super.setTheme(theme);
    breakAt("setTheme");
  }
}

const ON_THE_SCENE: SceneText = {
  ground: { halo: 0, ink: "dark" },
  sky: { halo: 0, ink: "dark" },
  top: { halo: 0, ink: "dark" },
};

const FAILED: LivingRangeViewedProperties = { fps: "none", mode: "fallback", reason: "failed" };
const LIVE: LivingRangeViewedProperties = { fps: "55_plus", mode: "live", reason: "none" };
const LOST: LivingRangeViewedProperties = {
  fps: "none",
  mode: "fallback",
  reason: "context_lost",
};

const idle: (() => void)[] = [];

let asked = 0;
let readyState: DocumentReadyState = "complete";

function moduleOf(openScene: OpenScene): SceneModule {
  return { openScene, warmStills: () => Promise.resolve() };
}

function keep(
  openScene: OpenScene = (options: SceneOptions) => new FakeScene(options),
): SceneKeeper {
  return new SceneKeeper(() => {
    asked += 1;
    return Promise.resolve(moduleOf(openScene));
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

function counted(): unknown[] {
  return vi.mocked(captureAnalyticsEvent).mock.calls.map(([event, properties]) => {
    expect(event).toBe(analyticsEvents.livingRangeViewed);

    return properties;
  });
}

function reported(): string[] {
  return vi.mocked(reportError).mock.calls.map(([error]) => String(error));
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
  address.pathname = routes.login;
  broken.clear();
  idle.length = 0;
  scenes.length = 0;
  vi.mocked(captureAnalyticsEvent).mockClear();
  vi.mocked(reportError).mockClear();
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

  it("opens at once, without waiting for an idle page, for a visitor it was warmed up for", async () => {
    const warmStills = vi.fn(() => Promise.resolve());
    const keeper = new SceneKeeper(() =>
      Promise.resolve({ ...moduleOf((options) => new FakeScene(options)), warmStills }),
    );
    await keeper.warm("dark");
    await keeper.warm("dark");
    expect(warmStills.mock.calls).toEqual([["dark"]]);

    keeper.enter(document.createElement("div"));
    keeper.show("login");
    await wait(0);

    expect(idle).toEqual([]);
    expect(onlyScene().options.step).toBe("login");
  });

  it("reports a warm-up that fails and still opens the scene once the page is idle", async () => {
    const missing = new Error("Loading chunk failed");
    const loadScene = vi
      .fn(() => Promise.resolve(moduleOf((options) => new FakeScene(options))))
      .mockRejectedValueOnce(missing);
    const keeper = new SceneKeeper(loadScene);
    await keeper.warm("light");
    expect(reported()).toEqual([String(missing)]);

    keeper.enter(document.createElement("div"));
    keeper.show("login");
    await wait(0);
    expect(scenes).toEqual([]);

    await becomeIdle();
    expect(onlyScene().hosts).toHaveLength(1);
    expect(reported()).toHaveLength(1);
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

    keeper.visit(routes.signup);
    expect(counted()).toEqual([FAILED]);
  });

  it("counts how the first scene of a page load ran once, on sign-up or onboarding only", async () => {
    const [login, landing, onboarding] = [0, 1, 2].map(() => document.createElement("div"));
    const keeper = keep();
    keeper.enter(login ?? document.body);
    keeper.visit(routes.login);
    keeper.show("login");
    await becomeIdle();
    onlyScene().options.onOutcome?.(LIVE);
    keeper.visit(routes.forgotPassword);
    keeper.leave(login ?? document.body);
    expect(counted()).toEqual([]);

    await wait(time.FIVE_SECONDS);
    keeper.enter(landing ?? document.body);
    keeper.visit(routes.invite("token"));
    keeper.show("auth");
    await becomeIdle();
    scenes.at(-1)?.options.onOutcome?.(LOST);
    keeper.leave(landing ?? document.body);
    expect(counted()).toEqual([]);

    keeper.enter(onboarding ?? document.body);
    keeper.visit(routes.onboarding);
    keeper.visit(routes.signup);
    expect(counted()).toEqual([LIVE]);
  });

  it("counts nothing for a scene that ends after its page was left", async () => {
    const signup = document.createElement("div");
    const keeper = keep();
    keeper.enter(signup);
    keeper.visit(routes.signup);
    keeper.show("auth");
    await becomeIdle();
    keeper.leave(signup);
    onlyScene().options.onOutcome?.(LIVE);

    expect(counted()).toEqual([]);
  });
});

interface Breakdown {
  readonly at: SceneCall;
  readonly name: string;
  readonly when?: (keeper: SceneKeeper, page: Element, next: Element) => Promise<void> | void;
}

const breakdowns: readonly Breakdown[] = [
  { at: "constructor", name: "it is made" },
  { at: "mount", name: "it opens" },
  {
    at: "mount",
    name: "it moves to the next page",
    when: (keeper, _, next) => keeper.enter(next),
  },
  { at: "setStep", name: "the step changes", when: (keeper) => keeper.show("auth") },
  { at: "setTheme", name: "the theme changes", when: (keeper) => keeper.setTheme("dark") },
  {
    at: "destroy",
    name: "it is destroyed",
    when: async (keeper, page) => {
      keeper.leave(page);
      await wait(time.FIVE_SECONDS);
    },
  },
];

describe("SceneKeeper with a scene that breaks", () => {
  const openBreakable = (options: SceneOptions) => new BreakableScene(options);

  it.each(breakdowns)(
    "reports it once and leaves the page bare for good, when $name",
    async ({ at, when }) => {
      const [page, next] = [document.createElement("div"), document.createElement("div")];
      const onText = vi.fn();
      const keeper = keep(openBreakable);

      keeper.followText(onText);
      keeper.enter(page);
      keeper.show("login");

      if (when === undefined) {
        broken.add(at);
        await becomeIdle();
      } else {
        await becomeIdle();
        expect(onText).toHaveBeenLastCalledWith(ON_THE_SCENE);
        expect(page.childElementCount).toBe(1);

        broken.add(at);
        await when(keeper, page, next);
      }

      expect(reported()).toEqual([`Error: ${at} broke`]);
      expect(onText).toHaveBeenLastCalledWith(null);
      expect([page, next].map(({ childElementCount }) => childElementCount)).toEqual([0, 0]);
      expect(onlyScene().destroyed).toBe(at !== "constructor" && at !== "destroy");

      broken.clear();
      keeper.enter(next);
      keeper.visit(routes.signup);
      keeper.show("inbox");
      keeper.setTheme("light");
      await becomeIdle();

      expect(asked).toBe(1);
      expect(scenes).toHaveLength(1);
      expect(next.childElementCount).toBe(0);
      expect(reported()).toHaveLength(1);
      expect(counted()).toEqual([FAILED]);
    },
  );

  it("clears the page and ignores the scene from then on, when it can't be destroyed either", async () => {
    const page = document.createElement("div");
    const onText = vi.fn();
    const keeper = keep(openBreakable);

    keeper.followText(onText);
    keeper.enter(page);
    keeper.show("login");
    await becomeIdle();

    broken.add("setStep").add("destroy");
    keeper.show("auth");
    onlyScene().options.onText?.(ON_THE_SCENE);

    expect(reported()).toEqual(["Error: setStep broke"]);
    expect(page.childElementCount).toBe(0);
    expect(onText).toHaveBeenLastCalledWith(null);
  });

  it("stands the picture fetched early on the page until the scene's code is here, or fails", async () => {
    const page = document.createElement("div");
    const arrival = Promise.withResolvers<SceneModule>();
    const keeper = new SceneKeeper(() => arrival.promise);
    await keeper.warmFirstStill("light");

    keeper.enter(page);
    keeper.show("login");
    expect(page.querySelectorAll("img")).toHaveLength(1);

    await becomeIdle();
    arrival.reject(new Error("Loading chunk failed"));
    await wait(0);
    expect(page.childElementCount).toBe(0);
  });

  it("leaves out the picture fetched early for the other theme", async () => {
    const page = document.createElement("div");
    const keeper = keep();
    await keeper.warmFirstStill("light");

    keeper.setTheme("dark");
    keeper.enter(page);
    keeper.show("login");

    expect(page.childElementCount).toBe(0);
  });

  it("opens no second scene from a request that was already on its way", async () => {
    const arrival = Promise.withResolvers<SceneModule>();
    const keeper = new SceneKeeper(() => arrival.promise);

    keeper.enter(document.createElement("div"));
    keeper.show("login");
    await becomeIdle();
    keeper.show("auth");
    await becomeIdle();

    broken.add("mount");
    arrival.resolve(moduleOf(openBreakable));
    await wait(0);

    expect(scenes).toHaveLength(1);
    expect(reported()).toEqual(["Error: mount broke"]);
  });
});

describe("LivingRangeBackdrop", () => {
  function Pages() {
    const [page, setPage] = useState("log in");
    const link = (name: string) =>
      createElement(
        "button",
        {
          key: name,
          onClick: () => {
            address.pathname = name === "sign up" ? routes.signup : routes.home;
            setPage(name);
          },
        },
        name,
      );
    const links = [link("sign up"), link("skeleton"), link("app")];

    if (page === "app") {
      return links;
    }

    const step = createElement(AuthStep, {
      autoFocus: false,
      children: links,
      stepKey: page === "log in" ? "login-choice" : "forgot-email",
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

  it("counts how the scene ran once the visitor goes from log in to sign up", async () => {
    mount(createElement(Pages));
    await becomeIdle();
    await vi.waitFor(() => expect(scenes).toHaveLength(1));
    onlyScene().options.onOutcome?.(LIVE);
    expect(counted()).toEqual([]);

    click(buttonNamed("sign up"));
    click(buttonNamed("skeleton"));
    click(buttonNamed("sign up"));
    expect(counted()).toEqual([LIVE]);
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
