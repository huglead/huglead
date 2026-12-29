import {
  time,
  type LivingRangeMode,
  type LivingRangeReason,
  type LivingRangeViewedProperties,
} from "@huglead/shared/constants";
import { isViewTransitionActive, viewTransitionEnd } from "../../lib/view-transition";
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
import {
  frameFor,
  mapSetFor,
  textHeightsFor,
  type MapSet,
  type TextHeights,
  type WindowSize,
} from "./frame";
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
const WAKING_UP_MS = time.ONE_SECOND;
const SETTLED_SECONDS = 10;
const HALO_STEPS = 100;
const NO_HELP: SceneWay = { ground: 0, sky: 0, top: 0 };
const SUNLIT_ROCK_HELP: SceneWay = { ...NO_HELP, ground: 0.06 };

type Mode = "destroyed" | "idle" | "live" | "loading" | "still";

type StillReason = Exclude<LivingRangeReason, "none">;

export interface SceneAssets {
  readonly packs: Readonly<Record<MapSet, string>>;
  readonly stills: Readonly<Record<StillFile, string>>;
}

export interface LivingRangeOptions {
  readonly answered?: boolean;
  readonly assets: SceneAssets;
  readonly findTextBelowCard?: () => Element | null;
  readonly onError?: (error: unknown) => void;
  readonly onOutcome?: (outcome: LivingRangeViewedProperties) => void;
  readonly onText?: (text: SceneText) => void;
  readonly readyStills?: Iterable<StillFile>;
  readonly seenAt?: number;
  readonly step: SceneStep;
  readonly theme: SceneTheme;
}

interface EarlyMaps {
  readonly file: Promise<ArrayBuffer>;
  readonly set: MapSet;
}

interface CanvasFade {
  readonly animation: Animation;
  readonly to: 0 | 1;
}

interface CopyFade {
  readonly animation: Animation;
  readonly light: SeenLight;
}

export class LivingRange {
  private readonly backing = new TextBacking();
  private canvas: HTMLCanvasElement | null = null;
  private canvasFade: CanvasFade | null = null;
  private copyFade: CopyFade | null = null;
  private earlyMaps: EarlyMaps | null = null;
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
  private run = new AbortController();
  private shownAt = Number.NEGATIVE_INFINITY;
  private size: WindowSize = { height: 0, width: 0 };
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
      ready: options.readyStills,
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

    if (this.mode === "live") {
      this.leaveCopy();
    }

    this.theme = theme;
    this.motion?.changeTheme(theme);

    if (this.mode === "live") {
      this.draw();
    } else {
      this.fadeStill(THEME_FADE_MS);
    }

    this.updateText(this.textBox());
  }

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

    this.earlyMaps = isViewTransitionActive() ? this.askEarlyForMaps(signal) : null;
    await viewTransitionEnd(signal);

    if (signal.aborted) {
      return;
    }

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

  private askEarlyForMaps(signal: AbortSignal): EarlyMaps {
    const set = mapSetFor(this.size);
    const file = fetchPack(this.options.assets.packs[set], signal);

    void Promise.allSettled([file]);

    return { file, set };
  }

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
      const file = await (this.earlyMaps?.set === set
        ? this.earlyMaps.file
        : fetchPack(this.options.assets.packs[set], signal));
      const pack = await readPack(file, watch);

      await engine.load(pack, watch.rest);
      signal.throwIfAborted();
      this.loadedSet = set;
    }
  }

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

  private async timeDraw(engine: SceneEngine, rest: Rest): Promise<number> {
    for (;;) {
      while (isViewTransitionActive()) {
        await rest();
      }

      await this.whenVisible();

      const before = performance.now();

      this.draw();
      await engine.settle(rest);

      if (
        document.visibilityState === "visible" &&
        this.hiddenAt < before &&
        !isViewTransitionActive()
      ) {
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

    if (!first && !isViewTransitionActive()) {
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

  private tell(mode: LivingRangeMode, reason: LivingRangeReason): void {
    if (this.hasTold) {
      return;
    }

    this.hasTold = true;
    this.options.onOutcome?.({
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
    if (this.mode === "still") {
      this.dropEngine();

      return;
    }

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

    if (width === 0 || height === 0 || (shorterOnly && isTyping())) {
      return;
    }

    if (width === size.width && height === size.height) {
      return;
    }

    this.size = { height, width };
    this.stills.resize(this.size, this.mode !== "live");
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

  private async changeMaps(): Promise<void> {
    const { canvas, engine } = this;

    if (canvas === null || engine === null) {
      return;
    }

    this.pause();
    this.mode = "loading";
    this.canvasFade = null;
    canvas.style.opacity = "0";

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

  private leaveCopy(): void {
    const { canvas } = this;

    if (canvas === null) {
      return;
    }

    const light = this.lightBehind(this.textBox());
    const copy = document.createElement("canvas");

    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.style.cssText = canvas.style.cssText;
    this.draw();
    copy.getContext("2d")?.drawImage(canvas, 0, 0);
    canvas.after(copy);
    copy.style.opacity = "0";

    const animation = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: THEME_FADE_MS,
      easing: "ease-in-out",
    });
    const fade = { animation, light };

    this.copyFade = fade;
    animation.onfinish = () => {
      copy.remove();

      if (this.copyFade === fade) {
        this.copyFade = null;
      }
    };
  }

  private fadeStill(duration: number): void {
    this.stills.fadeTo(this.picture, duration);
  }

  private get textHeights(): TextHeights {
    return textHeightsFor(this.size, window.scrollY);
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
    const way = this.motion?.wayAt(this.textHeights) ?? NO_HELP;

    this.backing.follow(box, way, frameFor(this.size), this.size, seconds);
  }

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
      heights: this.textHeights,
    });
  }

  private get liveShare(): number {
    if (this.canvasFade === null) {
      return 0;
    }

    const { animation, to } = this.canvasFade;
    const progress = progressOf(animation);

    return to === 1 ? progress : 1 - progress;
  }

  private lightBehind(box: TextBox | null): SeenLight {
    const share = this.liveShare;

    if (this.motion === null || share === 0) {
      return this.lightOnStills(box);
    }

    const zones = this.motion.wayAt(this.textHeights);
    const isOnSunlitRock = this.step === "review" && this.theme === "dark";
    const drawn: SeenLight = {
      help: isOnSunlitRock ? SUNLIT_ROCK_HELP : NO_HELP,
      way: { ...zones, ground: zones[this.zoneBelowCard(box)] },
    };
    const live =
      this.copyFade === null
        ? drawn
        : mixLight(this.copyFade.light, drawn, progressOf(this.copyFade.animation));

    return share === 1 ? live : mixLight(this.lightOnStills(box), live, share);
  }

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

function mixLight(from: SeenLight, to: SeenLight, amount: number): SeenLight {
  const mixZones = (one: SceneWay, other: SceneWay): SceneWay => ({
    ground: mix(one.ground, other.ground, amount),
    sky: mix(one.sky, other.sky, amount),
    top: mix(one.top, other.top, amount),
  });

  return { help: mixZones(from.help, to.help), way: mixZones(from.way, to.way) };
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
