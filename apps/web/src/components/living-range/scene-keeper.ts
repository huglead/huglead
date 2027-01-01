import {
  analyticsEvents,
  routes,
  time,
  type LivingRangeViewedProperties,
} from "@huglead/shared/constants";
import { captureAnalyticsEvent } from "../../lib/analytics";
import { reportError } from "../../lib/error-reporting";
import { runWhenLoadedAndIdle } from "../../lib/run-when-idle";
import { onAnswer } from "./answers";
import type { SceneText } from "./crossing";
import type { LivingRange } from "./living-range";
import type { SceneOptions } from "./open-scene";
import type { SceneStep, SceneTheme } from "./steps";

const LINGER_MS = time.FIVE_SECONDS;

type TextListener = (text: SceneText | null) => void;

interface FirstStill {
  image: HTMLImageElement;
  theme: SceneTheme;
}

export type Scene = Pick<LivingRange, "destroy" | "mount" | "setStep" | "setTheme">;
export type OpenScene = (options: SceneOptions) => Scene;

export interface SceneModule {
  readonly openScene: OpenScene;
  readonly warmStills: (theme: SceneTheme) => Promise<void>;
}

export class SceneKeeper {
  private answered = false;
  private cancelOpening: (() => void) | null = null;
  private firstStill: FirstStill | null = null;
  private hasCounted = false;
  private hasFailed = false;
  private host: Element | null = null;
  private isExpected = false;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<TextListener>();
  private readonly loadScene: () => Promise<SceneModule>;
  private outcome: LivingRangeViewedProperties | null = null;
  private pathname: string | null = null;
  private scene: Scene | null = null;
  private seenAt: number | undefined;
  private step: SceneStep | null = null;
  private text: SceneText | null = null;
  private theme: SceneTheme = "light";
  private watch: AbortController | null = null;

  public constructor(loadScene: () => Promise<SceneModule>) {
    this.loadScene = loadScene;
  }

  public readonly followText = (listener: TextListener): (() => void) => {
    this.listeners.add(listener);
    listener(this.text);

    return () => {
      this.listeners.delete(listener);
    };
  };

  public async warm(theme: SceneTheme): Promise<void> {
    if (this.isExpected || this.hasFailed) {
      return;
    }

    this.isExpected = true;

    try {
      const { warmStills } = await this.loadScene();

      await warmStills(theme);
    } catch (error) {
      this.isExpected = false;
      reportSceneError(error);
    }
  }

  public async warmFirstStill(theme: SceneTheme): Promise<void> {
    const { warmFirstStill } = await import("./warm-stills");

    this.firstStill = { image: await warmFirstStill(theme), theme };
  }

  public enter(host: Element): void {
    clearTimeout(this.leaving);
    this.host = host;
    this.guard(() => this.scene?.mount(host));
    this.open();
  }

  public leave(host: Element): void {
    if (this.host !== host) {
      return;
    }

    this.host = null;
    this.pathname = null;
    this.cancelOpening?.();
    this.leaving = setTimeout(() => this.close(host), LINGER_MS);
  }

  public visit(pathname: string): void {
    this.pathname = pathname;
    this.count();
  }

  public show(step: SceneStep | null): void {
    if (step === null) {
      return;
    }

    this.step = step;
    this.guard(() => this.scene?.setStep(step));

    if (step === "login") {
      this.watchVisitor();
      this.showFirstStill();
    }

    this.open();
  }

  public setTheme(theme: SceneTheme): void {
    this.theme = theme;
    this.guard(() => this.scene?.setTheme(theme));
  }

  private close(host: Element): void {
    this.drop(host);
    this.step = null;
    this.stopWatching();
    this.answered = false;
    this.seenAt = undefined;
  }

  private drop(host: Element | null): void {
    const { scene } = this;

    if (scene === null) {
      return;
    }

    this.scene = null;
    this.guard(() => scene.destroy());
    host?.replaceChildren();
    this.setText(null);
  }

  private guard(call: () => void): void {
    try {
      call();
    } catch (error) {
      this.giveUp(error);
    }
  }

  private giveUp(error: unknown): void {
    if (this.hasFailed) {
      return;
    }

    this.hasFailed = true;
    reportSceneError(error);
    this.settle({ fps: "none", mode: "fallback", reason: "failed" });
    this.drop(this.host);
    this.host?.replaceChildren();
  }

  private showFirstStill(): void {
    if (this.scene !== null || this.firstStill?.theme !== this.theme || this.hasFailed) {
      return;
    }

    const frame = document.createElement("div");

    frame.className = "landing-scene scene-wash";
    frame.append(this.firstStill.image);
    this.host?.replaceChildren(frame);
  }

  private open(): void {
    this.cancelOpening?.();
    this.cancelOpening = null;

    if (this.scene === null && this.host !== null && this.step !== null && !this.hasFailed) {
      if (this.isExpected) {
        void this.load();
      } else {
        this.cancelOpening = runWhenLoadedAndIdle(() => void this.load());
      }
    }
  }

  private async load(): Promise<void> {
    try {
      const { openScene } = await this.loadScene();

      if (this.scene === null && this.host !== null && this.step !== null && !this.hasFailed) {
        this.stopWatching();
        this.scene = openScene({
          answered: this.answered,
          findTextBelowCard: () => document.querySelector("[data-below-card]"),
          onError: reportSceneError,
          onOutcome: (outcome) => this.settle(outcome),
          onText: (text) => this.setText(this.hasFailed ? null : text),
          seenAt: this.seenAt,
          step: this.step,
          theme: this.theme,
        });
        this.scene.mount(this.host);
      }
    } catch (error) {
      this.giveUp(error);
    }
  }

  private settle(outcome: LivingRangeViewedProperties): void {
    this.outcome ??= outcome;
    this.count();
  }

  private count(): void {
    const isCounted = this.pathname === routes.signup || this.pathname === routes.onboarding;

    if (this.outcome !== null && isCounted && !this.hasCounted) {
      this.hasCounted = true;
      captureAnalyticsEvent(analyticsEvents.livingRangeViewed, this.outcome);
    }
  }

  private setText(text: SceneText | null): void {
    this.text = text;
    this.listeners.forEach((listener) => listener(text));
  }

  private stopWatching(): void {
    this.watch?.abort();
    this.watch = null;
  }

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

export const sceneKeeper = new SceneKeeper(() => import("./open-scene"));
