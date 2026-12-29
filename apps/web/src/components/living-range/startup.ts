import { isViewTransitionActive } from "../../lib/view-transition";
import type { Rest, Turns } from "./assets";

const LIVE_TURNS = 5;

export class StartupWatch implements Turns {
  public longest = 0;
  private frame = 0;
  private lastFrame = 0;
  private readonly signal: AbortSignal;
  private since = performance.now();
  private turns = 0;

  public constructor(signal: AbortSignal) {
    this.signal = signal;
    this.lastFrame = this.since;
    this.frame = requestAnimationFrame(this.watchFrames);
    signal.addEventListener("abort", () => this.stop(), { once: true });
    document.addEventListener("visibilitychange", this.startOver);
  }

  public readonly rest: Rest = async () => {
    this.pause();
    await new Promise((resolve) => setTimeout(resolve));
    this.signal.throwIfAborted();
    this.turns++;
    this.resume();
  };

  public readonly pause = (): void => {
    if (document.visibilityState === "visible") {
      this.longest = Math.max(this.longest, performance.now() - this.since);
    }
  };

  public readonly resume = (): void => {
    this.since = performance.now();
  };

  public stop(): void {
    this.pause();
    cancelAnimationFrame(this.frame);
    document.removeEventListener("visibilitychange", this.startOver);
  }

  private readonly startOver = (): void => {
    this.since = performance.now();
    this.lastFrame = this.since;
    this.turns = 0;
  };

  private readonly watchFrames = (): void => {
    const now = performance.now();

    if (
      this.turns >= LIVE_TURNS &&
      document.visibilityState === "visible" &&
      !isViewTransitionActive()
    ) {
      this.longest = Math.max(this.longest, now - this.lastFrame);
    }

    this.lastFrame = now;
    this.turns = 0;
    this.frame = requestAnimationFrame(this.watchFrames);
  };
}
