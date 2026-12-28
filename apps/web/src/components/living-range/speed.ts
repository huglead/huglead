import { time, type LivingRangeFps } from "@huglead/shared/constants";
import type { Resolution } from "./engine";
import { isPhone, isTall, type WindowSize } from "./frame";

export type SpeedVerdict = "changed" | "keep" | "stop";

const WIDE_LEVELS: readonly Resolution[] = [
  { fog: 0.5, scale: 1.5 },
  { fog: 0.5, scale: 1.25 },
  { fog: 0.5, scale: 1 },
  { fog: 0.4, scale: 1 },
  { fog: 0.33, scale: 1 },
  { fog: 0.3, scale: 0.8 },
  { fog: 0.25, scale: 0.65 },
];

const TALL_LEVELS: readonly Resolution[] = [
  { fog: 0.75, scale: 2 },
  { fog: 0.65, scale: 1.75 },
  { fog: 0.55, scale: 1.5 },
  { fog: 0.5, scale: 1.25 },
  { fog: 0.45, scale: 1 },
  { fog: 0.36, scale: 1 },
  { fog: 0.3, scale: 0.75 },
];

const LOWEST = WIDE_LEVELS.length - 1;
const TABLET_FOG_PIXELS = 432_000;

const TOO_SLOW_MS = 35.3;
const COMFORTABLE_MS = 20.5;
const USUAL_MS = time.ONE_SECOND / 60;
const HOPELESS_MS = 80;
const LONGEST_COUNTED_MS = 100;

const WARM_UP_FRAMES = 30;
const HOPELESS_FRAMES = 8;
const PATIENCE = 40;
const LAST_CHANCE_FRAMES = 60;

const ENOUGH_MS = time.TEN_SECONDS;
const ENOUGH_WHEN_SLOW_MS = 2 * time.TEN_SECONDS;
const ENOUGH_FRAMES_WHEN_LEFT = 60;

interface Lowered {
  readonly level: number;
  readonly pace: number;
}

export class SpeedGuard {
  private comfortable = COMFORTABLE_MS;
  private current = 0;
  private frames = 0;
  private lowered: Lowered | null = null;
  private pace = USUAL_MS;
  private recent: number[] = [];
  private strain = 0;

  public get level(): number {
    return this.current;
  }

  public startFrom(drawMs: number): SpeedVerdict {
    if (this.current === LOWEST) {
      return drawMs > HOPELESS_MS ? "stop" : "keep";
    }

    const level = [28, 38, 50, 65, 80].filter((limit) => drawMs > limit).length;

    return level === 0 ? "keep" : this.moveTo(Math.min(LOWEST, this.current + level + 1));
  }

  public frame(gap: number): SpeedVerdict {
    this.frames++;
    this.pace += (Math.min(gap, 200) - this.pace) * 0.08;
    this.recent.push(Math.min(gap, LONGEST_COUNTED_MS));

    if (this.recent.length > LAST_CHANCE_FRAMES) {
      this.recent.shift();
    }

    if (this.frames >= HOPELESS_FRAMES && median(this.recent) > HOPELESS_MS) {
      return this.current === LOWEST ? "stop" : this.moveTo(LOWEST);
    }

    if (this.current === LOWEST) {
      const tooSlow = this.frames >= LAST_CHANCE_FRAMES && average(this.recent) > TOO_SLOW_MS;

      return tooSlow ? "stop" : "keep";
    }

    if (this.frames <= WARM_UP_FRAMES) {
      return "keep";
    }

    if (this.pace <= this.comfortable) {
      this.strain = Math.max(0, this.strain - 2);

      return "keep";
    }

    this.strain += this.pace > 34 ? 3 : 1;

    return this.strain > PATIENCE ? this.lower() : "keep";
  }

  private lower(): SpeedVerdict {
    const { lowered, pace } = this;

    if (lowered !== null && pace > lowered.pace * 0.92 && pace < TOO_SLOW_MS) {
      this.comfortable = TOO_SLOW_MS;

      return this.moveTo(lowered.level);
    }

    this.lowered = { level: this.current, pace };

    return this.moveTo(Math.min(LOWEST, this.current + (pace > 34 ? 2 : 1)));
  }

  private moveTo(level: number): SpeedVerdict {
    this.current = level;
    this.frames = 0;
    this.pace = USUAL_MS;
    this.recent = [];
    this.strain = 0;

    return "changed";
  }
}

export class PaceMeter {
  private drawnMs = 0;
  private frames = 0;
  private measuredMs = 0;
  private readonly onEnough: () => void;

  public constructor(onEnough: () => void) {
    this.onEnough = onEnough;
  }

  public get fps(): LivingRangeFps {
    const measured = this.frames - WARM_UP_FRAMES;

    return measured > 0 ? fpsRangeOf(this.measuredMs / measured) : "none";
  }

  public frame(gap: number): void {
    const ms = Math.min(gap, LONGEST_COUNTED_MS);

    this.frames++;
    this.drawnMs += ms;
    this.measuredMs += this.frames > WARM_UP_FRAMES ? ms : 0;

    if (this.drawnMs >= (this.fps === "under_30" ? ENOUGH_WHEN_SLOW_MS : ENOUGH_MS)) {
      this.onEnough();
    }
  }

  public leave(): void {
    if (this.frames >= ENOUGH_FRAMES_WHEN_LEFT) {
      this.onEnough();
    }
  }
}

function fpsRangeOf(frameMs: number): LivingRangeFps {
  const fps = Math.round(time.ONE_SECOND / frameMs);

  if (fps < 30) {
    return "under_30";
  }

  if (fps < 45) {
    return "30_45";
  }

  return fps < 55 ? "45_55" : "55_plus";
}

export function resolutionFor(level: number, size: WindowSize, deviceScale: number): Resolution {
  const tall = isTall(size);
  const { fog, scale } = (tall ? TALL_LEVELS : WIDE_LEVELS)[level] ?? { fog: 0.25, scale: 0.65 };

  if (!tall || isPhone(size)) {
    return { fog, scale: Math.min(deviceScale, scale) };
  }

  const pixels = size.width * size.height;

  return {
    fog: Math.min(fog, Math.sqrt((TABLET_FOG_PIXELS * fog) / pixels)),
    scale: Math.min(deviceScale, scale, 1.5),
  };
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}
