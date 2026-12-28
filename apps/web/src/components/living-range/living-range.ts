import {
  time,
  type LivingRangeMode,
  type LivingRangeReason,
  type LivingRangeViewedProperties,
} from "@huglead/shared/constants";
import { onAnswer } from "./answers";
import { fetchPack, readPack, type Rest } from "./assets";
import { TextBacking, zoneBelowCard, type TextBox } from "./backing";
import {
  lightOnStills,
  lookOf,
  type SceneText,
  type SceneWay,
  type SeenLight,
  type StillLight,
  type TextLook,
} from "./crossing";
import { LostContextError, SceneEngine, UnsupportedError } from "./engine";
import { frameFor, mapSetFor, textHeightsFor, type MapSet, type WindowSize } from "./frame";
import { clamp, mix, progressOf } from "./maths";
import { isTooSlowHere, prefersStill, REDUCED_MOTION, rememberTooSlow } from "./memory";
import { SceneMotion } from "./motion";
import { PaceMeter, resolutionFor, SpeedGuard, type SpeedVerdict } from "./speed";
import { StartupWatch } from "./startup";
import {
  stillFor,
  type InkZone,
  type SceneStep,
  type SceneTheme,
  type StillPicture,
} from "./steps";
import { StillLayer, type StillFile } from "./stills";
import { washFor } from "./wash";

/** The sunrise is for someone who is still looking: later than this the scene opens sunlit. */
const INTRO_PATIENCE_MS = 4 * time.ONE_SECOND;
const SOFT_FADE_MS = 1.6 * time.ONE_SECOND;
const REVEAL_MS = 500;
const STILL_FADE_MS = 700;
const THEME_FADE_MS = 600;
const LONGEST_BLOCK_MS = 200;
const SHORTEST_FRAME_MS = 10.5;
const LONGEST_FRAME_MS = 50;
const AFTER_STEP_MS = time.ONE_SECOND;
const KEYBOARD_CLOSES_MS = 300;
/** A phone may tell only now what it took away while the page was in the background. */
const WAKING_UP_MS = time.ONE_SECOND;
const SETTLED_SECONDS = 10;
/** Finer steps of the halo can't be seen, and each one costs the page a style recalculation. */
const HALO_STEPS = 100;
const NO_HELP: SceneWay = { ground: 0, sky: 0, top: 0 };

type Mode = "destroyed" | "idle" | "live" | "loading" | "still";

type StillReason = Exclude<LivingRangeReason, "none">;

/** Where each file is. The build gives them names with a hash of their contents. */
export interface SceneAssets {
  readonly packs: Readonly<Record<MapSet, string>>;
  readonly stills: Readonly<Record<StillFile, string>>;
}

export interface LivingRangeOptions {
  /** Someone clicked, typed or focused a field before the scene was made. */
  readonly answered?: boolean;
  readonly assets: SceneAssets;
  /** Finds the text that stands below the card, which is the Back button. */
  readonly findTextBelowCard?: () => Element | null;
  readonly onError?: (error: unknown) => void;
  /** Called once: when a still takes over, or when the scene has run for a while. */
  readonly onOutcome?: (outcome: LivingRangeViewedProperties) => void;
  /** Called with the first look of the text on the scene and whenever it needs another one. */
  readonly onText?: (text: SceneText) => void;
  /** When the page was first seen, on the clock of `performance.now()`. */
  readonly seenAt?: number;
  readonly step: SceneStep;
  readonly theme: SceneTheme;
}

/** The canvas on its way in over the still, or out again. */
interface CanvasFade {
  readonly animation: Animation;
  readonly to: 0 | 1;
}

export class LivingRange {
  private readonly backing = new TextBacking();
  private canvas: HTMLCanvasElement | null = null;
  private canvasFade: CanvasFade | null = null;
  private engine: SceneEngine | null = null;
  private frameRequest = 0;
  private guard = new SpeedGuard();
  private hasTold = false;
  private hiddenAt = Number.NEGATIVE_INFINITY;
  private introWanted: boolean;
  private lastFrame = 0;
  private readonly life = new AbortController();
  private loadedSet: MapSet | null = null;
  private readonly meter = new PaceMeter(() => this.tell("live", "none"));
  private mode: Mode = "idle";
  private motion: SceneMotion | null = null;
  private readonly options: LivingRangeOptions;
  private readonly resizes: ResizeObserver;
  private readonly root = document.createElement("div");
  /** Ends with the engine, and with it whatever is still on its way for it. */
  private run = new AbortController();
  private shownAt = Number.NEGATIVE_INFINITY;
  private size: WindowSize = { height: 0, width: 0 };
  /** The step whose light is shown: an error keeps the light of the step before it. */
  private litStep: SceneStep;
  private step: SceneStep;
  private readonly stills: StillLayer;
  private text: SceneText | null = null;
  private theme: SceneTheme;
  private visibleSince = Number.POSITIVE_INFINITY;
  private watchTextUntil = 0;

  public constructor(options: LivingRangeOptions) {
    this.options = options;
    this.step = options.step;
    this.litStep = options.step;
    this.theme = options.theme;
    this.introWanted =
      options.step === "login" &&
      options.answered !== true &&
      !isTooLateForIntro(options.seenAt ?? Number.POSITIVE_INFINITY);
    this.stills = new StillLayer({
      onChange: () => this.watchText(),
      onError: (error) => this.options.onError?.(error),
      urls: options.assets.stills,
    });
    this.resizes = new ResizeObserver(() => this.measure());
    this.root.setAttribute("aria-hidden", "true");
    Object.assign(this.root.style, {
      inset: "0",
      overflow: "hidden",
      pointerEvents: "none",
      position: "absolute",
    });
    this.root.append(this.stills.element);
  }

  /** Puts the scene into a positioned element. Call it again to move it to another page. */
  public mount(host: Element): void {
    if (this.mode === "destroyed") {
      return;
    }

    host.append(this.root);
    this.measure();

    if (this.mode === "idle") {
      this.updateText(this.textBox());
      this.listen();
      this.begin();
    }

    this.play();
    this.watchText();
  }

  public setStep(step: SceneStep): void {
    if (step === this.step || this.mode === "destroyed") {
      return;
    }

    this.step = step;
    this.litStep = step === "error" ? this.litStep : step;
    this.introWanted = false;
    this.backing.expectJump();
    this.motion?.goTo(step);

    if (this.mode === "loading" || this.mode === "still") {
      this.fadeStill(STILL_FADE_MS);
    }

    this.watchText();
  }

  public setTheme(theme: SceneTheme): void {
    if (theme === this.theme || this.mode === "destroyed") {
      return;
    }

    this.theme = theme;

    if (this.mode === "live") {
      this.leaveCopy();
      this.motion?.changeTheme(theme);
      this.draw();
    } else {
      this.motion?.changeTheme(theme);
      this.fadeStill(THEME_FADE_MS);
    }

    this.updateText(this.textBox());
  }

  /** Shows the risen sun without the sunrise. */
  public skipIntro(): void {
    if (!this.introWanted || this.mode === "destroyed") {
      return;
    }

    this.introWanted = false;

    if (this.mode === "live") {
      this.motion?.finishIntro();
    } else {
      this.fadeStill(SOFT_FADE_MS);
    }
  }

  /** Stops everything and gives the graphics memory back. */
  public destroy(): void {
    this.meter.leave();
    this.mode = "destroyed";
    this.life.abort();
    this.resizes.disconnect();
    this.dropEngine();
    this.root.remove();
  }

  private get picture(): StillPicture {
    const name = this.introWanted ? "night" : stillFor(this.litStep, this.theme);

    return { name, theme: this.theme };
  }

  private listen(): void {
    const { signal } = this.life;
    const passive = { passive: true, signal };

    this.resizes.observe(this.root);

    onAnswer(() => {
      if (this.mode !== "live") {
        this.skipIntro();
      }
    }, signal);
    window.addEventListener("pointermove", (event) => this.lookAt(event), passive);
    document.documentElement.addEventListener(
      "pointerleave",
      () => this.motion?.lookAt([0, 0]),
      passive,
    );
    window.addEventListener("scroll", () => this.watchText(), { ...passive, capture: true });
    window.addEventListener(
      "focusout",
      () => setTimeout(() => this.measure(), KEYBOARD_CLOSES_MS),
      passive,
    );
    document.addEventListener("visibilitychange", () => this.onVisibility(), { signal });
    matchMedia(REDUCED_MOTION).addEventListener("change", () => this.onPreference(), { signal });
  }

  private begin(): void {
    const reason = prefersStill() ? "preference" : isTooSlowHere() ? "remembered" : null;

    if (reason !== null) {
      this.introWanted = false;
      this.mode = "still";
      void this.stills.show(this.picture);
      this.watchText();
      this.tell("fallback", reason);

      return;
    }

    this.mode = "loading";

    const still = this.stills.show(this.picture);

    this.onVisibility();
    void this.start(still);
  }

  private async start(still: Promise<void>): Promise<void> {
    this.run = new AbortController();

    const { signal } = this.run;
    const watch = new StartupWatch(signal);

    try {
      const canvas = this.createCanvas(signal);
      const engine = new SceneEngine(canvas);

      this.engine = engine;
      await Promise.all([engine.prepare(watch.rest), this.loadMaps(engine, watch, still)]);

      const tooSlow = await this.isTooSlowToOpen(engine, watch.rest);

      await this.loadMaps(engine, watch, still);
      watch.stop();

      if (tooSlow) {
        this.fallBack("slow_frames");
      } else if (watch.longest > LONGEST_BLOCK_MS) {
        this.fallBack("startup_block");
      } else {
        this.open(canvas);
      }
    } catch (error) {
      if (!signal.aborted) {
        this.giveUp(error);
      }
    } finally {
      watch.stop();
    }
  }

  private giveUp(error: unknown): void {
    if (error instanceof LostContextError) {
      this.onContextLost();
    } else if (error instanceof UnsupportedError) {
      this.fallBack("unsupported");
    } else {
      this.options.onError?.(error);
      this.fallBack("failed");
    }
  }

  /**
   * Loads the maps that fit the window, and the others when it is turned meanwhile. The still comes
   * first: the maps are twenty times its size and would only slow it down. Throws when the still takes
   * over for good while something is on its way.
   */
  private async loadMaps(
    engine: SceneEngine,
    watch: StartupWatch,
    still: Promise<void>,
  ): Promise<void> {
    const { signal } = this.run;

    watch.pause();
    await still;
    signal.throwIfAborted();

    while (this.loadedSet !== mapSetFor(this.size)) {
      const set = mapSetFor(this.size);
      const file = await fetchPack(this.options.assets.packs[set], signal);
      const pack = await readPack(file, watch);

      await engine.load(pack, watch.rest);
      signal.throwIfAborted();
      this.loadedSet = set;
    }
  }

  /** Draws the first pictures while nobody sees them, and picks the quality from the time they take. */
  private async isTooSlowToOpen(engine: SceneEngine, rest: Rest): Promise<boolean> {
    this.motion = this.createMotion();

    for (;;) {
      this.applyResolution();
      await this.timeDraw(engine, rest);

      const verdict = this.guard.startFrom(await this.timeDraw(engine, rest));

      if (verdict !== "changed") {
        return verdict === "stop";
      }
    }
  }

  /** In a tab in the background everything is slow, so only what was drawn in view counts. */
  private async timeDraw(engine: SceneEngine, rest: Rest): Promise<number> {
    for (;;) {
      await this.whenVisible();

      const before = performance.now();

      this.draw();
      await engine.settle(rest);

      if (document.visibilityState === "visible" && this.hiddenAt < before) {
        return performance.now() - before;
      }
    }
  }

  private async whenVisible(): Promise<void> {
    const { signal } = this.run;

    while (document.visibilityState === "hidden") {
      await new Promise((resolve) => {
        document.addEventListener("visibilitychange", resolve, { once: true, signal });
        signal.addEventListener("abort", resolve, { once: true });
      });
      signal.throwIfAborted();
    }
  }

  private createMotion(): SceneMotion {
    return new SceneMotion({ intro: this.introWanted, step: this.step, theme: this.theme });
  }

  private createCanvas(signal: AbortSignal): HTMLCanvasElement {
    const canvas = document.createElement("canvas");

    Object.assign(canvas.style, {
      height: "100%",
      inset: "0",
      opacity: "0",
      position: "absolute",
      width: "100%",
    });
    canvas.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
        this.onContextLost();
      },
      { signal },
    );
    this.canvas = canvas;
    this.root.append(canvas);

    return canvas;
  }

  private open(canvas: HTMLCanvasElement): void {
    if (isTooLateForIntro(this.visibleSince)) {
      this.introWanted = false;
    }

    this.motion = this.createMotion();
    this.reveal(canvas, this.introWanted ? REVEAL_MS : SOFT_FADE_MS);
  }

  private reveal(canvas: HTMLCanvasElement, duration: number): void {
    this.mode = "live";
    this.applyResolution();
    this.followText(this.textBox(), SETTLED_SECONDS);
    this.draw();
    this.fadeCanvas(canvas, 1, duration);
    this.updateText(this.textBox());
    this.play();
  }

  private fadeCanvas(canvas: HTMLCanvasElement, to: 0 | 1, duration: number): Animation {
    const animation = canvas.animate([{ opacity: 1 - to }, { opacity: to }], {
      duration,
      easing: "ease-in-out",
    });

    canvas.style.opacity = String(to);
    this.canvasFade = { animation, to };

    return animation;
  }

  private play(): void {
    if (this.mode === "live" && this.frameRequest === 0 && document.visibilityState === "visible") {
      this.lastFrame = 0;
      this.frameRequest = requestAnimationFrame(this.onFrame);
    }
  }

  private pause(): void {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0;
  }

  private readonly onFrame = (now: number): void => {
    // Between two pages the scene belongs to neither. It goes on from here once it is mounted again.
    if (!this.root.isConnected) {
      this.pause();

      return;
    }

    this.frameRequest = requestAnimationFrame(this.onFrame);

    const gap = now - this.lastFrame;

    if (gap < SHORTEST_FRAME_MS) {
      return;
    }

    const first = this.lastFrame === 0;
    const seconds =
      (first ? time.ONE_SECOND / 60 : Math.min(gap, LONGEST_FRAME_MS)) / time.ONE_SECOND;

    this.lastFrame = now;

    const box = this.textBox();

    this.motion?.advance(seconds);
    this.followText(box, seconds);
    this.draw();
    this.updateText(box);

    if (!first) {
      this.onVerdict(this.guard.frame(gap));
      this.meter.frame(gap);
    }
  };

  private onVerdict(verdict: SpeedVerdict): void {
    if (verdict === "stop") {
      this.fallBack("slow_frames");
    } else if (verdict === "changed") {
      this.applyResolution();
      this.draw();
    }
  }

  private draw(): void {
    const { backing, engine, motion, size } = this;

    if (engine !== null && motion !== null) {
      engine.render({ ...motion.frame(), ...backing.frame(frameFor(size), size, this.theme) });
    }
  }

  private applyResolution(): void {
    this.engine?.resize(
      this.size,
      resolutionFor(this.guard.level, this.size, window.devicePixelRatio),
    );
  }

  /** Fades to the still. The graphics memory is freed once nothing shows the canvas any more. */
  private fallBack(reason: StillReason): void {
    if (this.mode === "still" || this.mode === "destroyed") {
      return;
    }

    if (reason === "slow_frames" || reason === "startup_block") {
      rememberTooSlow();
    }

    this.tell("fallback", reason);

    const { canvas } = this;
    const wasLive = this.mode === "live";

    this.pause();
    this.introWanted = false;
    this.mode = "still";

    if (wasLive && reason !== "context_lost" && canvas !== null) {
      void this.uncoverStill(canvas);
    } else {
      if (wasLive) {
        this.stills.wash(this.picture);
      }

      this.dropEngine();
      this.fadeStill(STILL_FADE_MS);
    }

    this.watchText();
  }

  /** The last live picture stands still until the still has arrived, then it fades away. */
  private async uncoverStill(canvas: HTMLCanvasElement): Promise<void> {
    await this.stills.load(this.picture);

    if (this.mode !== "still") {
      return;
    }

    void this.stills.show(this.picture);

    if (this.canvas === canvas) {
      this.fadeCanvas(canvas, 0, STILL_FADE_MS).onfinish = () => {
        if (this.canvas === canvas) {
          this.dropEngine();
        }
      };
    }

    this.watchText();
  }

  /** Tells once how the scene ended up. A still after a live scene was told is no news. */
  private tell(mode: LivingRangeMode, reason: LivingRangeReason): void {
    if (this.hasTold) {
      return;
    }

    this.hasTold = true;
    this.options.onOutcome?.({
      // Slow frames are under 30 by their bar, and slow first pictures were no frames yet.
      fps: reason === "slow_frames" ? "under_30" : this.meter.fps,
      mode,
      reason,
    });
  }

  private dropEngine(): void {
    this.run.abort();
    this.pause();
    this.engine?.dispose();
    this.engine = null;
    this.canvas?.remove();
    this.canvas = null;
    this.canvasFade = null;
    this.loadedSet = null;
    this.motion = null;
  }

  private onContextLost(): void {
    // The canvas was on its way out over the still anyway, and shows nothing any more.
    if (this.mode === "still") {
      this.dropEngine();

      return;
    }

    // Phones take the context from pages in the background. That says nothing about the device.
    if (document.visibilityState === "visible" && performance.now() - this.shownAt > WAKING_UP_MS) {
      rememberTooSlow();
    }

    this.fallBack("context_lost");
  }

  private onVisibility(): void {
    if (document.visibilityState === "hidden") {
      this.hiddenAt = performance.now();
      this.meter.leave();
      this.pause();

      return;
    }

    if (this.hiddenAt > this.shownAt) {
      this.shownAt = performance.now();
    }

    if (this.visibleSince === Number.POSITIVE_INFINITY) {
      this.visibleSince = this.options.seenAt ?? performance.now();
      setTimeout(
        () => {
          if (this.mode === "loading") {
            this.skipIntro();
          }
        },
        this.visibleSince + INTRO_PATIENCE_MS - performance.now(),
      );
    }

    this.play();
  }

  private onPreference(): void {
    if (prefersStill()) {
      this.fallBack("preference");
    } else if (this.mode === "still") {
      this.dropEngine();
      this.guard = new SpeedGuard();
      this.begin();
    }
  }

  private measure(): void {
    const { clientHeight: height, clientWidth: width } = this.root;
    const { size } = this;
    const shorterOnly = width === size.width && height < size.height;

    // An open keyboard covers the picture, it doesn't squeeze it.
    if (width === 0 || height === 0 || (shorterOnly && isTyping())) {
      return;
    }

    if (width === size.width && height === size.height) {
      return;
    }

    this.size = { height, width };
    this.stills.resize(this.size);
    this.watchText();

    if (this.mode !== "live") {
      return;
    }

    if (this.loadedSet !== null && this.loadedSet !== mapSetFor(this.size)) {
      void this.changeMaps();
    } else {
      this.applyResolution();
      this.draw();
    }
  }

  /** A phone turned sideways shows more than the phone maps cover. */
  private async changeMaps(): Promise<void> {
    const { canvas, engine } = this;

    if (canvas === null || engine === null) {
      return;
    }

    this.pause();
    this.mode = "loading";
    this.canvasFade = null;
    canvas.style.opacity = "0";

    // The sun has risen by now, or is about to. The still doesn't take it back to the night.
    if (this.introWanted) {
      this.introWanted = false;
      this.motion = this.createMotion();
    }

    const { signal } = this.run;
    const still = this.stills.show(this.picture);
    const watch = new StartupWatch(signal);

    this.watchText();

    try {
      await this.loadMaps(engine, watch, still);
      this.applyResolution();
      this.draw();
      await engine.settle(watch.rest);
      await this.loadMaps(engine, watch, still);
      this.reveal(canvas, REVEAL_MS);
    } catch (error) {
      if (!signal.aborted) {
        this.giveUp(error);
      }
    } finally {
      watch.stop();
    }
  }

  private lookAt({ clientX, clientY, pointerType }: PointerEvent): void {
    if (pointerType === "mouse") {
      this.motion?.lookAt([
        clamp((clientX / window.innerWidth) * 2 - 1, -1),
        clamp((clientY / window.innerHeight) * 2 - 1, -1),
      ]);
    }
  }

  /** The theme changes under a copy of the last picture, which then fades away. */
  private leaveCopy(): void {
    const { canvas } = this;

    if (canvas === null) {
      return;
    }

    const copy = document.createElement("canvas");

    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.style.cssText = canvas.style.cssText;
    this.draw();
    copy.getContext("2d")?.drawImage(canvas, 0, 0);
    canvas.after(copy);
    copy.style.opacity = "0";
    copy.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: THEME_FADE_MS,
      easing: "ease-in-out",
    }).onfinish = () => copy.remove();
  }

  private fadeStill(duration: number): void {
    this.stills.fadeTo(this.picture, duration);
  }

  private textBox(): TextBox | null {
    const text = this.options.findTextBelowCard?.() ?? null;

    if (text === null) {
      return null;
    }

    const box = text.getBoundingClientRect();
    const corner = this.root.getBoundingClientRect();

    return [box.x - corner.x, box.y - corner.y, box.width, box.height];
  }

  private followText(box: TextBox | null, seconds: number): void {
    const way = this.motion?.wayAt(textHeightsFor(this.size)) ?? NO_HELP;

    this.backing.follow(box, way, frameFor(this.size), this.size, seconds);
  }

  /** The live scene follows the text with every frame. A still does it while something may change. */
  private watchText(): void {
    if (this.mode === "live") {
      return;
    }

    const already = this.watchTextUntil > performance.now();

    this.watchTextUntil = performance.now() + AFTER_STEP_MS;

    if (!already) {
      this.backStill();
    }
  }

  private readonly backStill = (): void => {
    if (this.mode === "live" || this.mode === "destroyed") {
      this.watchTextUntil = 0;

      return;
    }

    const box = this.textBox();
    const { drawn, way } = this.lightOnStills(box);

    this.updateText(box);
    this.stills.back(box, { mist: way.ground ** 2, opacity: drawn });

    if (performance.now() < this.watchTextUntil || this.stills.isFading) {
      requestAnimationFrame(this.backStill);
    }
  };

  private zoneBelowCard(box: TextBox | null): InkZone {
    return zoneBelowCard(box, frameFor(this.size), this.size);
  }

  private lightOnStills(box: TextBox | null): StillLight {
    return lightOnStills(this.stills.seenOver(washFor(this.step, this.theme)), {
      below: this.zoneBelowCard(box),
      heights: textHeightsFor(this.size),
    });
  }

  /** How much of the live picture is seen over the still. */
  private get liveShare(): number {
    if (this.canvasFade === null) {
      return 0;
    }

    const { animation, to } = this.canvasFade;
    const progress = progressOf(animation);

    return to === 1 ? progress : 1 - progress;
  }

  /** The light behind the text, from the pictures and the live scene over them. */
  private lightBehind(box: TextBox | null): SeenLight {
    const share = this.liveShare;

    if (this.motion === null || share === 0) {
      return this.lightOnStills(box);
    }

    const zones = this.motion.wayAt(textHeightsFor(this.size));
    const way = { ...zones, ground: zones[this.zoneBelowCard(box)] };

    if (share === 1) {
      return { help: NO_HELP, way };
    }

    const under = this.lightOnStills(box);
    const both = (from: SceneWay, to: SceneWay): SceneWay => ({
      ground: mix(from.ground, to.ground, share),
      sky: mix(from.sky, to.sky, share),
      top: mix(from.top, to.top, share),
    });

    return { help: both(under.help, NO_HELP), way: both(under.way, way) };
  }

  /** The ink and the halo of all text change here, in one frame. A settled light changes nothing. */
  private updateText(box: TextBox | null): void {
    const { help, way } = this.lightBehind(box);
    const look = (zone: InkZone, across: number, needed: number): TextLook => {
      const { halo, ink } = lookOf(zone, across);

      return { halo: Math.ceil(Math.max(halo, needed) * HALO_STEPS) / HALO_STEPS, ink };
    };
    const text = {
      ground: look("ground", way.ground, help.ground),
      sky: look("sky", way.sky, help.sky),
      top: look("top", way.top, help.top),
    };

    if (this.text === null || differs(text, this.text)) {
      this.text = text;
      this.options.onText?.(text);
    }
  }
}

function isTooLateForIntro(seenAt: number): boolean {
  return performance.now() - seenAt > INTRO_PATIENCE_MS;
}

function isTyping(): boolean {
  const { activeElement } = document;

  return activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement;
}

function differs(one: SceneText, other: SceneText): boolean {
  return (["ground", "sky", "top"] as const).some(
    (zone) => one[zone].halo !== other[zone].halo || one[zone].ink !== other[zone].ink,
  );
}
