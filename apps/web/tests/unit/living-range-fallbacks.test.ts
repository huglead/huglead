// @vitest-environment happy-dom
import { time, type LivingRangeViewedProperties } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneText } from "../../src/components/living-range/crossing";
import { LivingRange, type SceneAssets } from "../../src/components/living-range/living-range";
import type { SceneInk, SceneStep } from "../../src/components/living-range/steps";
import { storageKeys } from "../../src/lib/storage-keys";
import { mapStills } from "../support/living-range";
import {
  CAPPED_MS,
  DESKTOP,
  PHONE,
  PHONE_ON_ITS_SIDE,
  SceneDevice,
  SLOW_MS,
  SMOOTH_MS,
  TABLET,
  TABLET_ON_ITS_SIDE,
} from "../support/scene-device";
import { playViewTransition } from "../support/view-transition";

vi.mock("../../src/lib/error-reporting");
vi.mock("../../src/components/living-range/assets", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../src/components/living-range/assets")>();

  return { ...original, TERRAIN: { ...original.TERRAIN, shadow: 16 } };
});

const assets: SceneAssets = {
  packs: { phone: "/phone.bin", wide: "/wide.bin" },
  stills: mapStills((file) => `/${file}.avif`),
};

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const LOWEST_QUALITY_DRAW_MS = 70;

let device: SceneDevice;
let host: HTMLElement;
let errors: unknown[];
let outcomes: LivingRangeViewedProperties[];
let scenes: LivingRange[];
let texts: SceneText[];

function open(step: SceneStep = "goals"): LivingRange {
  const scene = new LivingRange({
    assets,
    onError: (error) => errors.push(error),
    onOutcome: (outcome) => outcomes.push(outcome),
    onText: (text) => texts.push(text),
    seenAt: performance.now(),
    step,
    theme: "light",
  });

  scenes.push(scene);
  scene.mount(host);

  return scene;
}

function still(): string | undefined {
  return [...host.querySelectorAll("div")]
    .map(({ style }) => /url\("?([^")]+)"?\)/u.exec(style.backgroundImage)?.[1])
    .findLast((file) => file !== undefined);
}

function isLive(): boolean {
  return host.querySelector("canvas")?.style.opacity === "1";
}

function maps(): string[] {
  return device.asked.filter((file) => file.endsWith(".bin"));
}

function rememberedAt(): string | null {
  return localStorage.getItem(storageKeys.livingRangeStill);
}

function rememberSince(ms: number): string {
  const at = String(Date.now() - ms);

  localStorage.setItem(storageKeys.livingRangeStill, at);

  return at;
}

function loseContext(): void {
  device.contexts[0]?.lose();
}

async function goLive(step?: SceneStep): Promise<LivingRange> {
  const scene = open(step);

  await device.until(isLive, "live");

  return scene;
}

async function expectStill(file: string): Promise<void> {
  await device.until(() => host.querySelector("canvas") === null && still() === file, file);
  expect(device.contexts.filter(({ isLost }) => !isLost)).toEqual([]);
}

beforeEach(() => {
  device = new SceneDevice();
  errors = [];
  outcomes = [];
  scenes = [];
  texts = [];
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  scenes.forEach((scene) => scene.destroy());
  device.restore();
  document.body.replaceChildren();
});

interface Fallback {
  readonly before?: () => void;
  readonly error?: string;
  readonly fps?: LivingRangeViewedProperties["fps"];
  readonly isRemembered?: boolean;
  readonly name: string;
  readonly needsMaps: boolean;
  readonly reason: LivingRangeViewedProperties["reason"];
  readonly whileLive?: () => Promise<void> | void;
  readonly whileLoading?: () => Promise<void> | void;
}

const fallbacks: readonly Fallback[] = [
  {
    before: () => {
      device.card.drawMs = LOWEST_QUALITY_DRAW_MS;
    },
    fps: "under_30",
    isRemembered: true,
    name: "frames under 30 a second at the lowest quality",
    needsMaps: true,
    reason: "slow_frames",
    whileLive: () => device.show(62, SLOW_MS),
  },
  {
    before: () => {
      device.card.drawMs = 90;
    },
    fps: "under_30",
    isRemembered: true,
    name: "first pictures that take over 80 ms at the lowest quality",
    needsMaps: true,
    reason: "slow_frames",
  },
  {
    before: () => device.during("linkProgram", 1, () => device.block(250)),
    isRemembered: true,
    name: "a page that can't answer for 250 ms at startup",
    needsMaps: true,
    reason: "startup_block",
  },
  {
    isRemembered: true,
    name: "a graphics process that holds up the page's frames for 250 ms at startup",
    needsMaps: true,
    reason: "startup_block",
    whileLoading: () => device.show(1, 250),
  },
  {
    isRemembered: true,
    name: "a context lost in view",
    needsMaps: true,
    reason: "context_lost",
    whileLive: () => device.contexts[0]?.lose(),
  },
  {
    before: () => device.during("linkProgram", 1, loseContext),
    isRemembered: true,
    name: "a context lost while the shaders are handed over",
    needsMaps: false,
    reason: "context_lost",
  },
  {
    before: () => device.during("getProgramParameter", 1, loseContext),
    isRemembered: true,
    name: "a context lost while the shaders are built",
    needsMaps: false,
    reason: "context_lost",
  },
  {
    name: "a context lost in the background",
    needsMaps: true,
    reason: "context_lost",
    whileLive: async () => {
      device.hide();
      device.contexts[0]?.lose();
      await device.show(1);
      device.reveal();
    },
  },
  {
    name: "a context lost in the background, told once the page is back",
    needsMaps: true,
    reason: "context_lost",
    whileLive: () => {
      device.hide();
      device.reveal();
      device.contexts[0]?.lose();
    },
  },
  {
    before: () => device.set(REDUCED_MOTION, true),
    name: "reduced motion",
    needsMaps: false,
    reason: "preference",
  },
  {
    before: () => device.set("(prefers-reduced-data: reduce)", true),
    name: "reduced data",
    needsMaps: false,
    reason: "preference",
  },
  {
    before: () => vi.stubGlobal("navigator", { connection: { saveData: true } }),
    name: "data saver",
    needsMaps: false,
    reason: "preference",
  },
  {
    name: "reduced motion that is turned on while the scene is live",
    needsMaps: true,
    reason: "preference",
    whileLive: () => device.set(REDUCED_MOTION, true),
  },
  {
    before: () => {
      device.card.kind = "none";
    },
    name: "no WebGL2",
    needsMaps: false,
    reason: "unsupported",
  },
  {
    before: () => {
      device.card.kind = "software";
    },
    name: "only software drawing",
    needsMaps: false,
    reason: "unsupported",
  },
  {
    before: () => {
      device.card.name =
        "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)";
    },
    name: "software drawing from a browser that was told not to",
    needsMaps: false,
    reason: "unsupported",
  },
  {
    before: () => {
      device.card.hasFloatTargets = false;
    },
    name: "a card without float targets",
    needsMaps: false,
    reason: "unsupported",
  },
  {
    before: () => device.missing.add("/wide.bin"),
    error: "404",
    name: "missing maps",
    needsMaps: true,
    reason: "failed",
  },
  {
    before: () => {
      device.card.shadersBuild = false;
    },
    error: "syntax error",
    name: "a shader that doesn't build",
    needsMaps: false,
    reason: "failed",
  },
  {
    before: () => {
      device.card.error = 1286;
    },
    error: "1286",
    name: "a picture that the card refuses to draw",
    needsMaps: true,
    reason: "failed",
  },
];

describe("LivingRange falls back to the still", () => {
  it.each(fallbacks)(
    "after $name: $reason",
    async ({
      before,
      error,
      fps = "none",
      isRemembered = false,
      needsMaps,
      reason,
      whileLive,
      whileLoading,
    }) => {
      before?.();
      const arrive = device.hold("/wide.bin");
      const scene = open();
      scene.setStep("titles");
      await whileLoading?.();
      arrive();

      if (whileLive !== undefined) {
        await device.until(isLive, "live");
        await whileLive();
      }

      await expectStill("/light-gold-landscape.avif");
      const at = rememberedAt();

      expect(outcomes).toEqual([{ fps, mode: "fallback", reason }]);
      expect(errors.map(String)).toEqual(
        error === undefined ? [] : [expect.stringContaining(error)],
      );
      expect(at !== null).toBe(isRemembered);
      expect(maps().length > 0).toBe(needsMaps);

      scene.setStep("signals");
      await expectStill("/light-morning-landscape.avif");
      await device.show(60);
      expect(device.waitingFrames).toBe(0);

      if (isRemembered) {
        scene.destroy();
        device.asked.length = 0;
        open();
        await expectStill("/light-dawn-landscape.avif");

        expect(outcomes.at(-1)).toEqual({ fps: "none", mode: "fallback", reason: "remembered" });
        expect(maps()).toEqual([]);
        expect(rememberedAt(), "the date of the first time counts").toBe(at);
      }
    },
  );

  it("for 30 days after it was too slow, and then tries again", async () => {
    rememberSince(time.THIRTY_DAYS - time.ONE_MINUTE);
    const scene = open();
    await expectStill("/light-dawn-landscape.avif");
    expect(device.contexts).toEqual([]);
    scene.destroy();

    rememberSince(time.THIRTY_DAYS + time.ONE_MINUTE);
    await goLive();
  });

  it("without a word when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Denied", "SecurityError");
    });
    await goLive();
    device.contexts[0]?.lose();
    await expectStill("/light-dawn-landscape.avif");

    expect(outcomes).toEqual([{ fps: "none", mode: "fallback", reason: "context_lost" }]);
    expect(errors).toEqual([]);
  });

  it("only while the visitor asks for less motion, unless the device is remembered", async () => {
    device.set(REDUCED_MOTION, true);
    open();
    await expectStill("/light-dawn-landscape.avif");

    device.set(REDUCED_MOTION, false);
    await device.until(isLive, "live");

    device.set(REDUCED_MOTION, true);
    await expectStill("/light-dawn-landscape.avif");
    rememberSince(0);
    const contexts = device.contexts.length;
    device.set(REDUCED_MOTION, false);
    await device.show(60);

    expect(device.contexts).toHaveLength(contexts);
    expect(still()).toBe("/light-dawn-landscape.avif");
    expect(outcomes, "told once").toHaveLength(1);
  });

  it("and starts afresh when less motion was asked for only for a moment", async () => {
    await goLive();
    device.set(REDUCED_MOTION, true);
    await device.show(2);
    device.set(REDUCED_MOTION, false);
    await device.until(isLive, "live again");
    await device.show(60);

    expect(isLive()).toBe(true);
    expect(rememberedAt()).toBeNull();
    expect(device.contexts.map(({ isLost }) => isLost)).toEqual([true, false]);
  });
});

describe("LivingRange stays live", () => {
  it("after a view transition that held up its frames, and starts only once that is over", async () => {
    const transition = playViewTransition();
    open();
    await device.show(2, 400);
    expect(device.contexts).toEqual([]);

    transition.finish();
    await device.until(isLive, "live");
    expect(maps(), "asked for during the transition, and only once").toEqual(["/wide.bin"]);
    expect(rememberedAt()).toBeNull();
  });

  it("after a view transition that held up its frames while it started", async () => {
    const arrive = device.hold("/wide.bin");
    open();
    await vi.waitFor(() => expect(device.contexts).toHaveLength(1));
    const transition = playViewTransition();
    await device.show(1, 330);
    transition.finish();
    arrive();
    await device.until(isLive, "live");
    expect(rememberedAt()).toBeNull();
  });

  it("at the best quality after a view transition that slowed down its first pictures", async () => {
    const { drawMs } = device.card;
    let transition: ReturnType<typeof playViewTransition> | undefined;
    device.during("fenceSync", 2, () => {
      transition = playViewTransition();
      device.card.drawMs = 90;
    });
    open();
    await device.until(() => transition !== undefined, "it draws the second picture");
    await device.show(30);
    device.card.drawMs = drawMs;
    transition?.finish();
    await device.until(isLive, "live");

    expect(host.querySelector("canvas")?.width).toBe(DESKTOP.width);
    expect(rememberedAt()).toBeNull();
  });

  it("at the best quality after a view transition that slowed down its frames", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    await goLive();
    await device.show(40);
    const { width } = host.querySelector("canvas") ?? {};
    const transition = playViewTransition();
    await device.show(20, SLOW_MS);
    transition.finish();
    await device.show(40);

    expect(width).toBeGreaterThan(DESKTOP.width);
    expect(host.querySelector("canvas")?.width).toBe(width);
  });

  it("at the lowest quality when its first pictures took 70 ms and its frames keep up", async () => {
    device.card.drawMs = LOWEST_QUALITY_DRAW_MS;
    await goLive();
    await device.show(70, CAPPED_MS);

    expect(isLive()).toBe(true);
    expect(rememberedAt()).toBeNull();
  });

  it("after the page couldn't answer for less than 200 ms", async () => {
    device.during("linkProgram", 1, () => device.block(170));
    await goLive();
  });

  it("after a while in the background, while it loaded and once it ran", async () => {
    const arrive = device.hold("/wide.bin");
    open();
    await device.show(10);
    device.hide();
    arrive();
    await device.show(20, time.ONE_SECOND);
    expect(isLive()).toBe(false);

    device.reveal();
    await device.until(isLive, "live");
    device.hide();
    await device.show(1, time.ONE_HOUR);
    device.reveal();
    await device.show(30);

    expect(isLive()).toBe(true);
    expect(rememberedAt()).toBeNull();
  });

  it("after a slow start in the background, and at the best quality", async () => {
    const { drawMs } = device.card;
    device.during("linkProgram", 1, () => device.block(250));
    device.during("fenceSync", 2, () => {
      device.hide();
      device.card.drawMs = time.ONE_SECOND;
    });
    device.hide();
    open();
    await device.show(5);
    device.reveal();
    await device.until(() => document.visibilityState === "hidden", "it draws the second picture");
    await device.show(5, time.ONE_SECOND);
    device.card.drawMs = drawMs;
    device.reveal();
    await device.until(isLive, "live");

    expect(host.querySelector("canvas")?.width).toBe(DESKTOP.width);
  });
});

describe("LivingRange while it is live", () => {
  it("asks for no still when a tablet is turned, and falls back to the one of its new shape", async () => {
    device.turn(TABLET);
    await goLive("signals");
    device.asked.length = 0;
    device.turn(TABLET_ON_ITS_SIDE);
    await device.show(60);
    expect(device.asked).toEqual([]);

    loseContext();
    await expectStill("/light-morning-landscape.avif");
  });

  it("changes the ink with the old picture that fades away after a change of the theme", async () => {
    const plain = (ink: SceneInk) => ({ halo: 0, ink });
    const inks = () => Object.values(texts.at(-1) ?? {}).map(({ ink }) => ink);
    const scene = await goLive("signals");
    device.tellsProgress = true;
    scene.setTheme("dark");
    expect(inks(), "in the first frame").toEqual(["dark", "dark", "dark"]);

    await device.show(12);
    expect(inks(), "after 200 of 600 ms").toEqual(["dark", "dark", "dark"]);

    await device.show(12);
    expect(inks(), "after 400 of 600 ms").toEqual(["light", "light", "light"]);

    await device.show(15);
    expect(texts.at(-1)).toEqual({
      ground: plain("light"),
      sky: plain("light"),
      top: plain("light"),
    });
  });
});

describe("LivingRange on a phone that is turned", () => {
  beforeEach(() => {
    device.turn(PHONE);
  });

  it.each([
    [PHONE, "/phone.bin", PHONE_ON_ITS_SIDE, "/wide.bin"],
    [PHONE_ON_ITS_SIDE, "/wide.bin", PHONE, "/phone.bin"],
  ])("opens with the maps of its new shape", async (from, first, to, second) => {
    device.turn(from);
    const arrive = device.hold(first);
    open();
    await device.until(() => maps().length === 1, "the first maps are asked for");
    device.turn(to);
    arrive();
    await device.until(isLive, "live");

    expect(maps()).toEqual([first, second]);
  });

  it("asks only for the maps of its new shape when it is turned before the still is here", async () => {
    const arrive = device.hold("/light-dawn-portrait.avif");
    open();
    await device.show(10);
    device.turn(PHONE_ON_ITS_SIDE);
    arrive();
    await device.until(isLive, "live");

    expect(maps()).toEqual(["/wide.bin"]);
  });

  it.each([
    ["reduced motion", "the still", "/light-dawn-landscape.avif"],
    ["reduced motion", "the maps", "/wide.bin"],
    ["a lost context", "the still", "/light-dawn-landscape.avif"],
    ["a lost context", "the maps", "/wide.bin"],
  ])("stays on the still after %s while %s of the new shape arrives", async (cause, _, file) => {
    const scene = await goLive();
    const arrive = device.hold(file);
    device.turn(PHONE_ON_ITS_SIDE);
    await device.until(() => device.asked.includes(file), file);

    if (cause === "reduced motion") {
      device.set(REDUCED_MOTION, true);
    } else {
      device.contexts[0]?.lose();
    }

    await device.show(5);
    arrive();
    await expectStill("/light-dawn-landscape.avif");
    await device.show(60);
    expect(device.waitingFrames).toBe(0);

    scene.setStep("signals");
    await expectStill("/light-morning-landscape.avif");
    expect(errors).toEqual([]);
  });

  it("doesn't go back to the night after the sunrise on log in", async () => {
    device.hold("/wide.bin");
    await goLive("login");
    expect(still()).toBe("/light-night-portrait.avif");

    device.turn(PHONE_ON_ITS_SIDE);
    await device.until(() => maps().includes("/wide.bin"), "the other maps are asked for");
    expect(still()).toBe("/light-sunrise-landscape.avif");
  });
});

describe("LivingRange gives back the memory of its decoded maps", () => {
  const MAPS = 7;
  const openMaps = () => device.bitmaps.filter(({ close }) => close.mock.calls.length === 0);
  const ends: readonly (readonly [string, (scene: LivingRange) => void])[] = [
    ["the scene is destroyed", (scene) => scene.destroy()],
    ["the context is lost", loseContext],
    ["less motion is asked for", () => device.set(REDUCED_MOTION, true)],
  ];

  it("once they are on the graphics card", async () => {
    await goLive();

    expect(device.bitmaps).toHaveLength(MAPS);
    expect(openMaps()).toEqual([]);
  });

  it.each(
    ends.flatMap(([name, end]) => [
      { call: "createImageBitmap" as const, end, name, nth: MAPS, when: "while they are decoded" },
      { call: "texImage2D" as const, end, name, nth: 3, when: "between two of them" },
    ]),
  )("when $name $when", async ({ call, end, nth }) => {
    device.during(call, nth, () => scenes.forEach(end));
    open();
    await device.until(() => device.bitmaps.length === MAPS, "all of them are decoded");
    await device.show(10);

    expect(isLive()).toBe(false);
    expect(openMaps()).toEqual([]);
  });

  it("when one of them can't be decoded, also of those that arrive after that", async () => {
    device.during("createImageBitmap", 3, () => {
      throw new DOMException("The source image could not be decoded.", "InvalidStateError");
    });
    open();
    await expectStill("/light-dawn-landscape.avif");
    await device.show(10);

    expect(outcomes).toEqual([{ fps: "none", mode: "fallback", reason: "failed" }]);
    expect(device.bitmaps).toHaveLength(MAPS - 1);
    expect(openMaps()).toEqual([]);
  });
});

describe("LivingRange tells how it ran", () => {
  it("once the page is hidden, and no fallback after that", async () => {
    await goLive();
    await device.show(40);
    device.hide();
    expect(outcomes, "too few frames to tell").toEqual([]);

    await device.show(1, time.ONE_HOUR);
    device.reveal();
    await device.show(25, SMOOTH_MS);
    device.hide();
    expect(outcomes).toEqual([{ fps: "55_plus", mode: "live", reason: "none" }]);

    device.reveal();
    device.contexts[0]?.lose();
    await expectStill("/light-dawn-landscape.avif");
    expect(outcomes).toHaveLength(1);
  });

  it("once it is destroyed", async () => {
    const scene = await goLive();
    await device.show(62, CAPPED_MS);
    scene.destroy();

    expect(outcomes).toEqual([{ fps: "30_45", mode: "live", reason: "none" }]);
    expect(device.contexts[0]?.isLost).toBe(true);
  });

  it.each([
    ["a tab in the background waits", () => device.hide()],
    ["the still is on its way", () => void device.hold("/light-dawn-landscape.avif")],
  ])("nothing when it is destroyed while %s, and stops waiting", async (_, before) => {
    before();
    const scene = open();
    await device.show(100);
    scene.destroy();
    device.reveal();
    await device.show(1);

    expect(outcomes).toEqual([]);
    expect(device.waitingFrames).toBe(0);
  });
});
