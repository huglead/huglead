import { httpStatus } from "@huglead/shared/constants";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { vi } from "vitest";

const ASSETS = resolve(import.meta.dirname, "../../src/components/living-range/assets");

const MAPS: ReadonlyMap<string, Uint8Array<ArrayBuffer>> = new Map(
  ["phone.bin", "wide.bin"].map((name) => [
    `/${name}`,
    Uint8Array.from(readFileSync(resolve(ASSETS, name))),
  ]),
);

export const SMOOTH_MS = 1000 / 60;
export const CAPPED_MS = 33.4;
export const SLOW_MS = 1000 / 25;

const LONGEST_WAIT_FRAMES = 2000;

interface WindowShape {
  readonly height: number;
  readonly width: number;
}

export const DESKTOP: WindowShape = { height: 900, width: 1440 };
export const PHONE: WindowShape = { height: 844, width: 390 };
export const PHONE_ON_ITS_SIDE: WindowShape = { height: 390, width: 844 };
export const TABLET: WindowShape = { height: 1024, width: 768 };
export const TABLET_ON_ITS_SIDE: WindowShape = { height: 768, width: 1024 };

type CanvasEvents = Pick<HTMLCanvasElement, "dispatchEvent">;
type DeviceCall =
  "createImageBitmap" | "fenceSync" | "getProgramParameter" | "linkProgram" | "texImage2D";

interface Card {
  drawMs: number;
  error: number;
  hasFloatTargets: boolean;
  kind: "hardware" | "none" | "software";
  name: string;
  shadersBuild: boolean;
}

const codes = new Map<string, number>();

function code(name: string): number {
  const known = codes.get(name) ?? (name === "NO_ERROR" ? 0 : 1000 * (codes.size + 1));

  codes.set(name, known);

  return known;
}

class Bitmap {
  public readonly close = vi.fn();
}

export class Context {
  public isLost = false;
  public readonly api: object;
  private readonly canvas: CanvasEvents;
  private readonly card: Card;
  private readonly count: (call: DeviceCall) => void;
  private readyAt = 0;

  public constructor(canvas: CanvasEvents, card: Card, count: (call: DeviceCall) => void) {
    this.canvas = canvas;
    this.card = card;
    this.count = count;
    this.api = new Proxy(this.functions(), {
      get: (functions, name) => {
        const own: unknown = Reflect.get(functions, name);

        return own ?? (/^[A-Z]/u.test(String(name)) ? code(String(name)) : () => ({}));
      },
    });
  }

  public lose(): void {
    if (!this.isLost) {
      this.isLost = true;
      setTimeout(() => {
        this.canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
      });
    }
  }

  private functions(): object {
    const { card } = this;

    return {
      clientWaitSync: () => {
        if (this.isLost) {
          return code("WAIT_FAILED");
        }

        return code(performance.now() < this.readyAt ? "TIMEOUT_EXPIRED" : "CONDITION_SATISFIED");
      },
      createShader: () => (this.isLost ? null : {}),
      fenceSync: () => {
        this.count("fenceSync");
        this.readyAt = performance.now() + card.drawMs;

        return {};
      },
      getError: () => card.error,
      getExtension: (name: string) => {
        if (this.isLost) {
          return null;
        }

        if (name === "WEBGL_lose_context") {
          return { loseContext: () => this.lose() };
        }

        if (name === "WEBGL_debug_renderer_info") {
          return { UNMASKED_RENDERER_WEBGL: code("UNMASKED_RENDERER_WEBGL") };
        }

        return name === "EXT_color_buffer_float" && card.hasFloatTargets ? {} : null;
      },
      getParameter: (what: number) =>
        what === code("UNMASKED_RENDERER_WEBGL") ? card.name : "WebKit WebGL",
      getProgramParameter: (_: unknown, what: number) => {
        this.count("getProgramParameter");

        if (this.isLost) {
          return null;
        }

        return what === code("LINK_STATUS") ? card.shadersBuild : 0;
      },
      getShaderInfoLog: () => "ERROR: 0:1: syntax error",
      isContextLost: () => this.isLost,
      linkProgram: () => this.count("linkProgram"),
      texImage2D: (...values: readonly unknown[]) => {
        if (values.at(-1) instanceof Bitmap) {
          this.count("texImage2D");
        }
      },
    };
  }
}

export class SceneDevice {
  public readonly asked: string[] = [];
  public readonly bitmaps: Bitmap[] = [];
  public readonly card: Card = {
    drawMs: 4,
    error: 0,
    hasFloatTargets: true,
    kind: "hardware",
    name: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
    shadersBuild: true,
  };
  public readonly contexts: Context[] = [];
  public readonly missing = new Set<string>();
  public tellsProgress = false;
  private blockedMs = 0;
  private readonly calls = new Map<DeviceCall, number>();
  private readonly events = new Map<string, () => void>();
  private frameId = 0;
  private frames = new Map<number, FrameRequestCallback>();
  private readonly held = new Map<string, (() => void)[]>();
  private readonly queries = new Map<string, EventTarget>();
  private readonly settings = new Set<string>();
  private readonly resized = new Set<() => void>();
  private shape: WindowShape = DESKTOP;
  private visibility: DocumentVisibilityState = "visible";

  public constructor() {
    vi.useFakeTimers({
      now: new Date("2026-12-28T06:00:00Z"),
      toFake: ["Date", "clearTimeout", "performance", "setTimeout"],
    });
    this.fakeClock();
    this.fakeCard();
    this.fakeFiles();
    this.fakeWindow();
  }

  public restore(): void {
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
    Reflect.deleteProperty(Element.prototype, "animate");
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }

  public async show(count: number, gap = SMOOTH_MS): Promise<void> {
    for (let i = 0; i < count; i++) {
      await vi.advanceTimersByTimeAsync(gap);

      if (this.visibility === "visible") {
        const { frames } = this;

        this.frames = new Map();
        frames.forEach((callback) => callback(performance.now()));
      }

      await new Promise((goOn) => {
        setImmediate(goOn);
      });
    }
  }

  public async until(isDone: () => boolean, what: string): Promise<void> {
    for (let i = 0; !isDone(); i++) {
      if (i === LONGEST_WAIT_FRAMES) {
        throw new Error(`Never: ${what}`);
      }

      await this.show(1);
    }
  }

  public during(call: DeviceCall, nth: number, event: () => void): void {
    this.events.set(`${call} ${nth}`, event);
  }

  public block(ms: number): void {
    this.blockedMs += ms;
  }

  public get waitingFrames(): number {
    return this.frames.size;
  }

  public hide(): void {
    this.setVisibility("hidden");
  }

  public reveal(): void {
    this.setVisibility("visible");
  }

  public turn(shape: WindowShape): void {
    this.shape = shape;
    this.resized.forEach((callback) => callback());
  }

  public set(query: string, isOn: boolean): void {
    if (isOn) {
      this.settings.add(query);
    } else {
      this.settings.delete(query);
    }

    this.queries.get(query)?.dispatchEvent(new Event("change"));
  }

  public hold(file: string): () => void {
    const waiting: (() => void)[] = [];

    this.held.set(file, waiting);

    return () => {
      this.held.delete(file);
      waiting.forEach((goOn) => goOn());
    };
  }

  private readonly count = (call: DeviceCall): number => {
    const nth = (this.calls.get(call) ?? 0) + 1;

    this.calls.set(call, nth);
    this.events.get(`${call} ${nth}`)?.();

    return nth;
  };

  private fakeClock(): void {
    const now = performance.now.bind(performance);

    vi.spyOn(performance, "now").mockImplementation(() => now() + this.blockedMs);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      this.frames.set(++this.frameId, callback);

      return this.frameId;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => this.frames.delete(id));
  }

  private fakeCard(): void {
    const { card, contexts, count } = this;

    vi.stubGlobal(
      "WebGL2RenderingContext",
      class {
        public static readonly CLAMP_TO_EDGE = code("CLAMP_TO_EDGE");
      },
    );
    Reflect.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value(this: HTMLCanvasElement, kind: string, options?: WebGLContextAttributes) {
        const isRefused =
          card.kind === "none" ||
          (card.kind === "software" && options?.failIfMajorPerformanceCaveat === true);

        if (kind !== "webgl2" || isRefused) {
          return null;
        }

        const context = new Context(this, card, count);

        contexts.push(context);

        return context.api;
      },
    });
  }

  private fakeFiles(): void {
    const arrive = async (file: string): Promise<void> => {
      this.asked.push(file);

      const waiting = this.held.get(file);

      if (waiting !== undefined) {
        await new Promise<void>((goOn) => waiting.push(goOn));
      }
    };
    const { missing } = this;

    HTMLImageElement.prototype.decode = async function (this: HTMLImageElement) {
      const file = new URL(this.src, "http://localhost").pathname;

      await arrive(file);

      if (missing.has(file)) {
        throw new Error("The source image cannot be decoded");
      }
    };
    vi.stubGlobal("fetch", async (file: string, { signal }: RequestInit = {}) => {
      await arrive(file);
      signal?.throwIfAborted();

      return missing.has(file)
        ? new Response(null, { status: httpStatus.NOT_FOUND })
        : new Response(MAPS.get(file)?.slice());
    });

    class Inflate extends TransformStream<Uint8Array, Uint8Array> {
      public constructor() {
        const parts: Uint8Array[] = [];

        super({
          flush: (stream) => stream.enqueue(inflateRawSync(Buffer.concat(parts))),
          transform: (part) => {
            parts.push(part);
          },
        });
      }
    }

    vi.stubGlobal("DecompressionStream", Inflate);
    vi.stubGlobal("ImageBitmap", Bitmap);
    vi.stubGlobal("createImageBitmap", async () => {
      const bitmap = new Bitmap();
      const nth = this.count("createImageBitmap");

      await new Promise((goOn) => {
        setTimeout(goOn, nth);
      });
      this.bitmaps.push(bitmap);

      return bitmap;
    });
  }

  private fakeWindow(): void {
    const { queries, resized, settings } = this;

    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      () => this.shape.width,
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      () => this.shape.height,
    );
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => this.visibility);
    vi.stubGlobal("matchMedia", (query: string) => {
      const events = queries.get(query) ?? new EventTarget();

      queries.set(query, events);

      return Object.defineProperty(events, "matches", {
        configurable: true,
        get: () => settings.has(query),
      });
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly callback: () => void;

        public constructor(callback: () => void) {
          this.callback = callback;
        }

        public observe(): void {
          resized.add(this.callback);
        }

        public disconnect(): void {
          resized.delete(this.callback);
        }
      },
    );
    Element.prototype.animate = (_, options) => {
      const animation = new Animation();
      const duration = typeof options === "object" ? Number(options.duration) : 0;
      const startedAt = performance.now();

      if (this.tellsProgress) {
        Object.defineProperty(animation, "effect", {
          value: {
            getComputedTiming: () => {
              const progress = (performance.now() - startedAt) / duration;

              return { progress: progress < 1 ? progress : null };
            },
          },
        });
      }

      setTimeout(() => {
        animation.dispatchEvent(new Event("finish"));
      }, duration);

      return animation;
    };
  }

  private setVisibility(visibility: DocumentVisibilityState): void {
    this.visibility = visibility;
    document.dispatchEvent(new Event("visibilitychange"));
  }
}
