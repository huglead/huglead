// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowSize } from "../../src/components/living-range/frame";
import {
  LivingRange,
  type LivingRangeOptions,
  type SceneAssets,
} from "../../src/components/living-range/living-range";
import { openScene } from "../../src/components/living-range/open-scene";
import type { StillName, StillPicture } from "../../src/components/living-range/steps";
import { type StillFile, StillLayer } from "../../src/components/living-range/stills";
import { warmFirstStill, warmStills } from "../../src/components/living-range/warm-stills";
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
const TALL_TABLET = { height: 1280, width: 800 };
const PATIENCE_MS = 4000;

const stills: Readonly<Record<StillFile, string>> = mapStills((file) => `/${file}.avif`);
const assets: SceneAssets = { packs: { phone: "/phone.bin", wide: "/wide.bin" }, stills };

let asked: Asked[] = [];

function layerOf({
  onChange = vi.fn(),
  onError = vi.fn(),
}: Partial<ConstructorParameters<typeof StillLayer>[0]> = {}): StillLayer {
  return new StillLayer({ onChange, onError, urls: stills });
}

function light(name: StillName): StillPicture {
  return { name, theme: "light" };
}

function sheets(layer: StillLayer): HTMLElement[] {
  return [...layer.element.querySelectorAll("div")].filter(({ style }) =>
    style.backgroundImage.includes("linear-gradient"),
  );
}

function pictureOn(sheet: HTMLElement): HTMLElement | undefined {
  return [...sheet.querySelectorAll("div")].find(({ style }) =>
    style.backgroundImage.includes("url("),
  );
}

function painted(layer: StillLayer): string[] {
  return sheets(layer).map(
    (sheet) =>
      /url\("?([^")]+)"?\)/.exec(pictureOn(sheet)?.style.backgroundImage ?? "")?.[1] ?? "colours",
  );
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
    const layer = layerOf();
    layer.resize(DESKTOP);
    layer.show(light("night"));

    expect(asked).toMatchObject([{ file: "/light-night-landscape.avif", priority: "low" }]);
    expect(painted(layer)).toEqual([]);

    await settle(() => asked[0]?.arrive());

    expect(painted(layer)).toEqual(["/light-night-landscape.avif"]);
  });

  it("paints a picture that was fetched before in the first frame, without a request or a fade", () => {
    const layer = new StillLayer({
      onChange: vi.fn(),
      onError: vi.fn(),
      ready: ["light-night-landscape"],
      urls: stills,
    });
    layer.resize(DESKTOP);
    layer.show(light("night"));

    expect(painted(layer)).toEqual(["/light-night-landscape.avif"]);
    expect(layer.isFading).toBe(false);
    expect(asked).toEqual([]);
  });

  it("leaves the colours of a picture that doesn't arrive, and tells about it once", async () => {
    const onError = vi.fn();
    const missing = new Error("404");
    const layer = layerOf({ onError });
    layer.resize(DESKTOP);
    layer.show(light("dawn"));
    await settle(() => asked[0]?.fail(missing));

    expect(painted(layer)).toEqual(["colours"]);

    layer.show(light("dawn"));
    await settle(() => layer.resize({ ...DESKTOP, width: 1500 }));

    expect(onError.mock.calls).toEqual([[missing]]);
    expect(asked).toHaveLength(1);
  });

  it("changes bare colours in one frame, and fades wherever a picture comes or goes", async () => {
    const onChange = vi.fn();
    const layer = layerOf({ onChange });
    const next = async (picture: StillPicture, answer: (file: Asked) => void) => {
      onChange.mockClear();
      await settle(() => layer.fadeTo(picture, 700));
      await settle(() => asked.splice(0).forEach(answer));
      expect(onChange).toHaveBeenCalledOnce();
    };
    const missing = ({ fail }: Asked) => fail(new Error("404"));
    layer.resize(DESKTOP);

    await next(light("gold"), missing);
    await next(light("morning"), missing);

    expect(layer.isFading).toBe(false);
    expect(layer.seenOver(light("night"))).toEqual([
      { amount: 1, isBare: true, picture: light("morning") },
    ]);

    await next(light("dawn"), ({ arrive }) => arrive());

    expect(layer.isFading).toBe(true);
    expect(layer.seenOver(light("night"))).toMatchObject([
      { isBare: true, picture: light("morning") },
      { isBare: false, picture: light("dawn") },
    ]);
  });

  it("fades only the top of the tall picture, which can end below the window's top, into its colours", () => {
    const layer = new StillLayer({
      onChange: vi.fn(),
      onError: vi.fn(),
      ready: ["light-night-landscape", "light-night-portrait"],
      urls: stills,
    });
    const fades = () =>
      sheets(layer).map((sheet) =>
        [sheet, pictureOn(sheet)].map((element) =>
          element?.style.maskImage.includes("linear-gradient(transparent"),
        ),
      );
    layer.resize(TALL_TABLET);
    layer.show(light("night"));

    expect(painted(layer)).toEqual(["/light-night-portrait.avif"]);
    expect(fades()).toEqual([[false, true]]);

    layer.resize(DESKTOP);

    expect(painted(layer)).toEqual(["/light-night-landscape.avif"]);
    expect(fades()).toEqual([[false, false]]);
  });

  it("holds the top colour until a tall picture that starts low in the window is solid", () => {
    const layer = new StillLayer({
      onChange: vi.fn(),
      onError: vi.fn(),
      ready: ["light-night-landscape", "light-night-portrait"],
      urls: stills,
    });
    const topOf = (size: WindowSize) => {
      layer.resize(size);
      layer.show(light("night"));
      const sheet = sheets(layer)[0];
      const { height = "", top = "" } = (sheet && pictureOn(sheet)?.style) ?? {};

      return {
        heldTo: Number(/#213377 ([\d.]+)px/.exec(sheet?.style.backgroundImage ?? "")?.[1]),
        solidFrom: Number.parseFloat(top) + Number.parseFloat(height) / 10,
      };
    };
    const { heldTo, solidFrom } = topOf({ height: 1400, width: 700 });

    expect(heldTo).toBeGreaterThan(300);
    expect(heldTo).toBeCloseTo(solidFrom);
    expect(topOf(PHONE).heldTo).toBe(0);
    expect(topOf(DESKTOP).heldTo).toBe(0);
  });

  it("leaves no picture on the bare colours", () => {
    const layer = new StillLayer({
      onChange: vi.fn(),
      onError: vi.fn(),
      ready: ["light-night-landscape"],
      urls: stills,
    });
    layer.resize(DESKTOP);
    layer.show(light("night"));
    layer.wash(light("night"));

    expect(painted(layer)).toEqual(["colours"]);
  });

  it("shows the newest picture, in the shape the window has by then", async () => {
    const layer = layerOf();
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
  function desktopHost(): HTMLElement {
    const host = document.createElement("div");
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(DESKTOP.width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(DESKTOP.height);
    document.body.append(host);

    return host;
  }

  function firstStill(options: Partial<LivingRangeOptions>): string | undefined {
    const host = desktopHost();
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

  it("opens on the picture the landing page fetched early, without asking for it again", async () => {
    vi.stubGlobal("innerWidth", DESKTOP.width);
    vi.stubGlobal("innerHeight", DESKTOP.height);
    const early = warmFirstStill("light");
    asked[0]?.arrive();
    await early;

    const scene = openScene({ seenAt: performance.now(), step: "login", theme: "light" });
    scene.mount(desktopHost());
    scene.destroy();
    await settle(() => void warmStills("light"));

    expect(asked.map(({ priority }) => priority)).toEqual(["low", "low"]);
  });
});
