import type { SceneFrame, WindClocks } from "./engine";
import { clearWeather, type Weather } from "./light";
import { clamp, smoothstep, type Vec2 } from "./maths";
import { sceneFor, type SceneInk, type SceneStep, type SceneTheme } from "./steps";

const DAY_FROM = 0.7;
const NIGHT = 0.255;
const INTRO = { gradeDelay: 0.3, gradeLag: 0.84, sunDelay: 0.3, sunLag: 0.7 };
const SETTLE_SECONDS = 9;
const GUST = 1.8;

/** Speed of each layer in km per second, and its share of the gust while the light changes. */
const WIND: Readonly<Record<keyof WindClocks, Vec2>> = {
  bank: [0.028, 1],
  banner: [0.026, 0.5],
  cirrus: [0.0055, 0.03],
  detail: [0.044, 1],
  fast: [0.09, 0.9],
  looseCloud: [0.03, 1],
  patch: [0.055, 0.2],
  ridge: [0.034, 1],
  slow: [0.05, 0.9],
  swell: [0.024, 1],
  warp: [0.05, 0.7],
};

/** Chases its target through three equal lags: it starts softly and never overshoots. */
class Chase {
  public value: number;
  private pull = 0;
  private speed = 0;

  public constructor(value: number) {
    this.value = value;
  }

  public step(target: number, lag: number, seconds: number): void {
    const count = Math.ceil(seconds * 240 - 1e-6);
    const slice = seconds / count;

    for (let i = 0; i < count; i++) {
      this.pull +=
        ((target - this.value) / lag ** 3 - (3 * this.speed) / lag ** 2 - (3 * this.pull) / lag) *
        slice;
      this.speed += this.pull * slice;
      this.value += this.speed * slice;
    }
  }
}

interface LightPosition {
  readonly grade: number;
  readonly sun: number;
}

export interface MotionStart {
  /** Opens in the blue hour and lets the sun rise. */
  readonly intro: boolean;
  readonly step: SceneStep;
  readonly theme: SceneTheme;
}

export type MotionFrame = Pick<
  SceneFrame,
  "clocks" | "eye" | "grade" | "skyRelief" | "sun" | "sunPatches" | "theme" | "warp" | "weather"
>;

/** Everything that moves, as a function of time: no canvas and no page in here. */
export class SceneMotion {
  private base: LightPosition;
  private readonly clocks: Record<keyof WindClocks, number> = {
    bank: 0,
    banner: 0,
    cirrus: 0,
    detail: 0,
    fast: 0,
    looseCloud: 0,
    patch: 0,
    ridge: 0,
    slow: 0,
    swell: 0,
    warp: 0,
  };
  private eye: Vec2 = [0, 0];
  private readonly grade: Chase;
  private lag = 0.5;
  private openedAt = 0;
  /** The step whose light is shown: an error keeps the light of the step before it. */
  private placed: SceneStep;
  private pointer: Vec2 = [0, 0];
  private rising: boolean;
  private seconds = 0;
  private step: SceneStep;
  private readonly sun: Chase;
  private theme: SceneTheme;
  private readonly weather: Readonly<Record<keyof Weather, Chase>>;
  private wind = 1;

  public constructor({ intro, step, theme }: MotionStart) {
    const weather = { ...clearWeather, ...sceneFor(step).weather };

    this.step = step;
    this.placed = step;
    this.theme = theme;
    this.rising = intro;
    this.base = sceneFor(step)[theme];
    this.sun = new Chase(intro ? NIGHT : this.base.sun);
    this.grade = new Chase(intro ? 0 : this.base.grade);
    this.weather = {
      bank: new Chase(weather.bank),
      banner: new Chase(weather.banner),
      cirrus: new Chase(weather.cirrus),
      exposure: new Chase(weather.exposure),
      looseCloud: new Chase(weather.looseCloud),
      sea: new Chase(weather.sea),
      sunlight: new Chase(weather.sunlight),
    };

    if (!intro) {
      for (let i = 0; i < SETTLE_SECONDS * 30; i++) {
        this.advance(1 / 30);
      }
    }
  }

  /** The ink that reads on the sky as it is right now. */
  public get skyInk(): SceneInk {
    return this.theme === "light" && this.grade.value > DAY_FROM ? "dark" : "light";
  }

  public goTo(step: SceneStep): void {
    const before = sceneFor(this.placed)[this.theme];
    const next = sceneFor(step)[this.theme];
    const held = { grade: this.grade.value, sun: this.sun.value };

    if (step === "error") {
      this.base = held;
    } else if (next.sun >= before.sun) {
      this.base = {
        grade: Math.max(next.grade, held.grade),
        sun: Math.max(next.sun, held.sun),
      };
    } else {
      this.base = next;
    }

    this.step = step;
    this.placed = step === "error" ? this.placed : step;
    this.lag = 0.5 + 0.9 * Math.min(0.3, Math.abs(this.base.sun - this.sun.value));
    this.openedAt = this.seconds;
    this.rising = false;
  }

  /** Jumps to the other theme's light. The caller fades between the two pictures. */
  public changeTheme(theme: SceneTheme): void {
    const from = sceneFor(this.placed)[this.theme];
    const to = sceneFor(this.placed)[theme];
    const shift = { grade: to.grade - from.grade, sun: to.sun - from.sun };

    this.theme = theme;
    this.sun.value += shift.sun;
    this.grade.value += shift.grade;
    this.base = { grade: this.base.grade + shift.grade, sun: this.base.sun + shift.sun };
  }

  /** The sun is up within a second instead of rising at its own pace. */
  public finishIntro(): void {
    if (this.rising && this.sun.value < this.base.sun - 0.02) {
      this.rising = false;
      this.lag = 0.22;
      this.openedAt = this.seconds;
    }
  }

  public lookAt(pointer: Vec2): void {
    this.pointer = pointer;
  }

  public advance(seconds: number): void {
    const before = this.sun.value;
    const { creep, weather, wind = 1 } = sceneFor(this.step);
    const [distance, slowness] = creep;
    const open = this.seconds + seconds - this.openedAt - (this.rising ? 3 : 1.5);
    const crept = distance * (1 - Math.exp(-Math.max(0, open) / slowness));

    this.seconds += seconds;

    if (this.rising) {
      const { gradeDelay, gradeLag, sunDelay, sunLag } = INTRO;

      this.sun.step(this.seconds < sunDelay ? NIGHT : this.base.sun + crept, sunLag, seconds);
      this.grade.step(this.seconds < gradeDelay ? 0 : this.base.grade + crept, gradeLag, seconds);
    } else {
      this.sun.step(this.base.sun + crept, this.lag, seconds);
      this.grade.step(this.base.grade + crept, this.lag, seconds);
    }

    this.sun.value = clamp(this.sun.value);
    this.grade.value = clamp(this.grade.value);

    const target = { ...clearWeather, ...weather };

    for (const name of weatherNames) {
      this.weather[name].step(target[name], this.lag, seconds);
    }

    this.wind += (wind - this.wind) * (1 - Math.exp(-seconds / 0.9));

    const gust = GUST * Math.min(Math.abs(this.sun.value - before), 0.25 * seconds);

    for (const name of windNames) {
      const [speed, share] = WIND[name];

      this.clocks[name] += seconds * this.wind * speed + gust * share;
    }

    this.eye = [
      follow(this.eye[0], this.pointer[0] * 0.0046, seconds),
      follow(this.eye[1], this.pointer[1] * 0.0018, seconds),
    ];
  }

  public frame(): MotionFrame {
    const { weather } = this;

    return {
      clocks: { ...this.clocks },
      eye: this.eye,
      grade: this.grade.value,
      skyRelief: smoothstep(0, 5, this.seconds),
      sun: this.sun.value,
      sunPatches: smoothstep(3.5, 12, this.seconds),
      theme: this.theme,
      warp: 0.15 * smoothstep(0, 9, this.seconds),
      weather: {
        bank: weather.bank.value,
        banner: weather.banner.value,
        cirrus: weather.cirrus.value,
        exposure: weather.exposure.value,
        looseCloud: weather.looseCloud.value,
        sea: weather.sea.value,
        sunlight: weather.sunlight.value,
      },
    };
  }
}

const weatherNames = [
  "bank",
  "banner",
  "cirrus",
  "exposure",
  "looseCloud",
  "sea",
  "sunlight",
] as const satisfies readonly (keyof Weather)[];

const windNames = [
  "bank",
  "banner",
  "cirrus",
  "detail",
  "fast",
  "looseCloud",
  "patch",
  "ridge",
  "slow",
  "swell",
  "warp",
] as const satisfies readonly (keyof WindClocks)[];

function follow(value: number, target: number, seconds: number): number {
  const next = value + (target - value) * (1 - Math.exp(-seconds / 0.28));

  return Math.abs(target - next) < 2e-5 ? target : next;
}
