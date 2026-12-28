import {
  crossingAt,
  isCrossing,
  wayAcross,
  type Crossing,
  type SceneWay,
  type SkyCrossing,
} from "./crossing";
import type { SceneFrame, WindClocks } from "./engine";
import type { TextHeights } from "./frame";
import { clearWeather, type Weather } from "./light";
import { clamp, smoothstep, type Vec2 } from "./maths";
import { sceneFor, type SceneStep, type SceneTheme } from "./steps";

/** The grades at which text changes its ink in the light theme. The dark one stays dark enough. */
const GROUND_CROSSING: Crossing = { flip: 0.604, from: 0.5995, to: 0.6085 };
const SKY_CROSSING: SkyCrossing = {
  flip: 0.687,
  from: 0.667,
  later: 0.012,
  sooner: 0.016,
  to: 0.731,
};
/** From the first text that needs help to the last one, wherever on the sky they stand. */
const WHOLE_SKY_CROSSING: Crossing = { flip: 0.684, from: 0.656, to: 0.743 };
/** The sky brightens more between two steps here than anywhere else, so it takes up to 6 s. */
const CROSSING_LAG = 0.92;
const NIGHT = 0.255;
const INTRO = { gradeDelay: 0.3, gradeLag: 0.84, sunDelay: 0.3, sunLag: 0.7 };
const SETTLE_SECONDS = 9;
const GUST = 1.8;

/** Speed of each layer in km per second, and its share of the gust while the light changes. */
const WIND: Readonly<Record<keyof WindClocks, Vec2>> = {
  bank: [0.028, 1],
  banner: [0.026, 0.5],
  cirrus: [0.0055, 0.03],
  cirrusTurn: [0.05, 0.7],
  detail: [0.044, 1],
  fast: [0.09, 0.9],
  looseCloud: [0.03, 1],
  patch: [0.055, 0.2],
  ridge: [0.034, 1],
  slow: [0.05, 0.9],
  swell: [0.024, 1],
  warp: [0.05, 0.7],
};

/**
 * In seconds of calm wind: the high clouds drift past `middle` once, then they swing to and fro around
 * it. If they drifted on, they would lie behind the text above the card after a minute or two.
 */
const CIRRUS_SWING = { middle: 38, reach: 26 };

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
    cirrusTurn: 0,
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

  /** Which ink the light carries right now, at the heights where the text stands. */
  public wayAt({ sky, top }: TextHeights): SceneWay {
    const crossing = (height: number): Crossing => {
      const { flip, from, to } = crossingAt(height, SKY_CROSSING);

      return { flip, from: Math.max(from, WHOLE_SKY_CROSSING.from), to };
    };

    return wayBy(this.theme, this.grade.value, crossing(sky), crossing(top));
  }

  public goTo(step: SceneStep): void {
    const before = sceneFor(this.placed)[this.theme];
    const next = sceneFor(step)[this.theme];
    const held = { grade: this.grade.value, sun: this.sun.value };

    // The light never comes to rest where neither ink reads by itself.
    if (step === "error") {
      this.base = this.restsClear(held, step) ? held : this.base;
    } else if (next.sun >= before.sun) {
      const furthest = {
        grade: Math.max(next.grade, held.grade),
        sun: Math.max(next.sun, held.sun),
      };

      this.base = this.restsClear(furthest, step) ? furthest : next;
    } else {
      this.base = next;
    }

    this.step = step;
    this.placed = step === "error" ? this.placed : step;
    this.lag =
      this.wholeWay(this.grade.value).sky === this.wholeWay(this.base.grade).sky
        ? 0.5 + 0.9 * Math.min(0.3, Math.abs(this.base.sun - this.sun.value))
        : CROSSING_LAG;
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
      clocks: {
        ...this.clocks,
        cirrus: swing(this.clocks.cirrus, WIND.cirrus),
        cirrusTurn: swing(this.clocks.cirrusTurn, WIND.cirrusTurn),
      },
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

  /** The way of all text together: at 0 and at 1 none of it needs help any more. */
  private wholeWay(grade: number): SceneWay {
    return wayBy(this.theme, grade, WHOLE_SKY_CROSSING, WHOLE_SKY_CROSSING);
  }

  /** Whether text reads by itself at a light, and as far as it creeps on from there. */
  private restsClear({ grade }: LightPosition, step: SceneStep): boolean {
    const [creep] = sceneFor(step).creep;

    return !isCrossing(this.wholeWay(grade)) && !isCrossing(this.wholeWay(grade + creep));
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
  "cirrusTurn",
  "detail",
  "fast",
  "looseCloud",
  "patch",
  "ridge",
  "slow",
  "swell",
  "warp",
] as const satisfies readonly (keyof WindClocks)[];

function wayBy(theme: SceneTheme, grade: number, sky: Crossing, top: Crossing): SceneWay {
  return theme === "dark"
    ? { ground: 0, sky: 0, top: 0 }
    : {
        ground: wayAcross(grade, GROUND_CROSSING),
        sky: wayAcross(grade, sky),
        top: wayAcross(grade, top),
      };
}

function swing(clock: number, [speed]: Vec2): number {
  const { middle, reach } = CIRRUS_SWING;
  const over = clock / speed - middle;

  return over <= 0 ? clock : speed * (middle + reach * Math.sin(over / reach));
}

function follow(value: number, target: number, seconds: number): number {
  const next = value + (target - value) * (1 - Math.exp(-seconds / 0.28));

  return Math.abs(target - next) < 2e-5 ? target : next;
}
