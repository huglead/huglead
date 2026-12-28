import type { Rest, Turns } from "./assets";

const LIVE_TURNS = 5;

/**
 * Cuts the startup into short pieces and measures the longest one. Only what happens in view counts:
 * a tab in the background is slow, and nobody waits for it.
 */
export class StartupWatch implements Turns {
  /** The longest time in ms that the startup kept the page from answering or from being drawn. */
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

  /** Gives the page a turn. */
  public readonly rest: Rest = async () => {
    this.pause();
    await new Promise((resolve) => setTimeout(resolve));
    this.signal.throwIfAborted();
    this.turns++;
    this.resume();
  };

  /** Waiting for a download or a decoder is not work: pause before it and resume after it. */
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

  // The graphics process can hold up the page's frames while its scripts still run. That shows as a
  // long wait for a frame with many of our own turns in between.
  private readonly watchFrames = (): void => {
    const now = performance.now();

    if (this.turns >= LIVE_TURNS && document.visibilityState === "visible") {
      this.longest = Math.max(this.longest, now - this.lastFrame);
    }

    this.lastFrame = now;
    this.turns = 0;
    this.frame = requestAnimationFrame(this.watchFrames);
  };
}
