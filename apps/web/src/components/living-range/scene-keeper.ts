import { time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting";
import { runWhenLoadedAndIdle } from "../../lib/run-when-idle";
import { onAnswer } from "./answers";
import type { LivingRange } from "./living-range";
import type { SceneOptions } from "./open-scene";
import type { SceneInks, SceneStep, SceneTheme } from "./steps";

/** Long enough for the next page to arrive, so the scene moves there instead of starting again. */
const LINGER_MS = time.FIVE_SECONDS;

type Listener = () => void;

export type Scene = Pick<LivingRange, "destroy" | "mount" | "setStep" | "setTheme">;
export type OpenScene = (options: SceneOptions) => Scene;

/** Owns the one scene of the tab and carries it from page to page. */
export class SceneKeeper {
  private answered = false;
  private cancelOpening: (() => void) | null = null;
  private hasFailed = false;
  private host: Element | null = null;
  private inks: SceneInks | null = null;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<Listener>();
  private readonly loadScene: () => Promise<OpenScene>;
  private scene: Scene | null = null;
  private seenAt: number | undefined;
  private step: SceneStep | null = null;
  private theme: SceneTheme = "light";
  /** Notices what someone does on the log in page while the scene is still on its way. */
  private watch: AbortController | null = null;

  public constructor(loadScene: () => Promise<OpenScene>) {
    this.loadScene = loadScene;
  }

  /** The inks the scene asks for, or `null` while there is no scene. */
  public readonly getInks = (): SceneInks | null => this.inks;

  public readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  public enter(host: Element): void {
    clearTimeout(this.leaving);
    this.host = host;
    this.scene?.mount(host);
    this.open();
  }

  public leave(host: Element): void {
    if (this.host !== host) {
      return;
    }

    this.host = null;
    this.cancelOpening?.();
    this.leaving = setTimeout(() => this.close(), LINGER_MS);
  }

  /** `null` keeps the light of the last step, for while a page doesn't know its step yet. */
  public show(step: SceneStep | null): void {
    if (step === null) {
      return;
    }

    this.step = step;
    this.scene?.setStep(step);

    if (step === "login") {
      this.watchVisitor();
    }

    this.open();
  }

  public setTheme(theme: SceneTheme): void {
    this.theme = theme;
    this.scene?.setTheme(theme);
  }

  private close(): void {
    this.scene?.destroy();
    this.scene = null;
    this.step = null;
    this.stopWatching();
    this.answered = false;
    this.seenAt = undefined;
    this.setInks(null);
  }

  private open(): void {
    this.cancelOpening?.();
    this.cancelOpening = null;

    if (this.scene === null && this.host !== null && this.step !== null && !this.hasFailed) {
      this.cancelOpening = runWhenLoadedAndIdle(() => void this.load());
    }
  }

  private async load(): Promise<void> {
    try {
      const openScene = await this.loadScene();

      if (this.scene === null && this.host !== null && this.step !== null) {
        this.stopWatching();
        this.scene = openScene({
          answered: this.answered,
          findTextBelowCard: () => document.querySelector("[data-below-card]"),
          onError: reportSceneError,
          onInks: (inks) => this.setInks(inks),
          seenAt: this.seenAt,
          step: this.step,
          theme: this.theme,
        });
        this.scene.mount(this.host);
      }
    } catch (error) {
      this.hasFailed = true;
      reportSceneError(error);
    }
  }

  private setInks(inks: SceneInks | null): void {
    this.inks = inks;
    this.listeners.forEach((listener) => listener());
  }

  private stopWatching(): void {
    this.watch?.abort();
    this.watch = null;
  }

  /** The sunrise is for someone who has just come and hasn't done anything yet. */
  private watchVisitor(): void {
    if (this.scene !== null || this.watch !== null) {
      return;
    }

    const watch = new AbortController();
    const { signal } = watch;
    const see = () => {
      if (document.visibilityState === "visible") {
        this.seenAt ??= performance.now();
      }
    };

    this.watch = watch;
    see();
    document.addEventListener("visibilitychange", see, { signal });
    onAnswer(() => {
      this.answered = true;
    }, signal);
  }
}

function reportSceneError(error: unknown): void {
  reportError(error, { tags: { optional_widget: "living-range" } });
}

export const sceneKeeper = new SceneKeeper(async () => (await import("./open-scene")).openScene);
