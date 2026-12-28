// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LivingRange,
  type LivingRangeOptions,
  type SceneAssets,
} from "../../src/components/living-range/living-range";
import type { StillName, StillPicture } from "../../src/components/living-range/steps";
import { type StillFile, StillLayer } from "../../src/components/living-range/stills";
import { mapStills } from "../support/living-range";

vi.mock("../../src/lib/error-reporting");

interface Asked {
  arrive: () => void;
  fail: (error: Error) => void;
  file: string;
  priority: string;
}

const DESKTOP = { height: 900, width: 1440 };
const PHONE = { height: 844, width: 390 };
const PATIENCE_MS = 4000;

const stills: Readonly<Record<StillFile, string>> = mapStills((file) => `/${file}.avif`);
const assets: SceneAssets = { packs: { phone: "/phone.bin", wide: "/wide.bin" }, stills };

let asked: Asked[] = [];

function light(name: StillName): StillPicture {
  return { name, theme: "light" };
}

function painted(layer: StillLayer): string[] {
  return [...layer.element.querySelectorAll("div")]
    .map((element) => element.style.backgroundImage)
    .filter((image) => image.includes("linear-gradient"))
    .map((image) => /url\("?([^")]+)"?\)/.exec(image)?.[1] ?? "colours");
}

async function settle(change: () => void): Promise<void> {
  change();
  await new Promise((resolve) => setTimeout(resolve));
}

beforeEach(() => {
  asked = [];
  HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
    return new Promise<void>((resolve, reject) => {
      asked.push({
        arrive: resolve,
        fail: reject,
        file: new URL(this.src, "http://localhost").pathname,
        priority: this.fetchPriority,
      });
    });
  };
  Element.prototype.animate = () => new Animation();
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  Reflect.deleteProperty(Element.prototype, "animate");
});

describe("StillLayer", () => {
  it("asks for a picture at low priority and paints it only once it is here", async () => {
    const layer = new StillLayer(stills, vi.fn());
    layer.resize(DESKTOP);
    layer.show(light("night"));

    expect(asked).toMatchObject([{ file: "/light-night-landscape.avif", priority: "low" }]);
    expect(painted(layer)).toEqual([]);

    await settle(() => asked[0]?.arrive());

    expect(painted(layer)).toEqual(["/light-night-landscape.avif"]);
  });

  it("leaves the colours of a picture that doesn't arrive, and tells about it once", async () => {
    const onError = vi.fn();
    const missing = new Error("404");
    const layer = new StillLayer(stills, onError);
    layer.resize(DESKTOP);
    layer.show(light("dawn"));
    await settle(() => asked[0]?.fail(missing));

    expect(painted(layer)).toEqual(["colours"]);

    layer.show(light("dawn"));
    await settle(() => layer.resize({ ...DESKTOP, width: 1500 }));

    expect(onError.mock.calls).toEqual([[missing]]);
    expect(asked).toHaveLength(1);
  });

  it("shows the newest picture, in the shape the window has by then", async () => {
    const layer = new StillLayer(stills, vi.fn());
    layer.resize(DESKTOP);
    layer.show(light("sunrise"));
    layer.fadeTo(light("dawn"), 700);
    layer.resize(PHONE);
    await settle(() => asked.splice(0).forEach(({ arrive }) => arrive()));
    await settle(() => asked.splice(0).forEach(({ arrive }) => arrive()));

    expect(painted(layer).at(-1)).toBe("/light-dawn-portrait.avif");
  });
});

describe("LivingRange", () => {
  function firstStill(options: Partial<LivingRangeOptions>): string | undefined {
    const host = document.createElement("div");
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(DESKTOP.width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(DESKTOP.height);
    document.body.append(host);
    const scene = new LivingRange({ assets, step: "login", theme: "light", ...options });
    scene.mount(host);
    const [first] = asked;
    scene.destroy();

    return first?.file;
  }

  it("opens before sunrise only for someone who has just come and done nothing yet", () => {
    const now = performance.now();
    const night = "/light-night-landscape.avif";
    const sunrise = "/light-sunrise-landscape.avif";

    expect(firstStill({ seenAt: now })).toBe(night);
    asked = [];
    expect(firstStill({ answered: true, seenAt: now })).toBe(sunrise);
    asked = [];
    expect(firstStill({ seenAt: now - PATIENCE_MS - 1 })).toBe(sunrise);
    asked = [];
    expect(firstStill({ seenAt: now, step: "auth" })).toBe(sunrise);
  });
});
