import { interpolate, interpolateColors } from "remotion";
import { ease, lerp, progress } from "../../kit/math/motion";
import { DURATION, FRAME } from "./timeline";

type Tone = "glow" | "high" | "horizon" | "lit" | "low" | "mist" | "shadow" | "zenith";

type Palette = Record<Tone, string>;

interface Hour extends Palette {
  at: number;
}

const firstLight: Palette = {
  zenith: "#6496da",
  high: "#a3bfe9",
  low: "#e9d3df",
  horizon: "#ffceaa",
  glow: "#ffb56f",
  shadow: "#4a72a9",
  lit: "#a9bfdc",
  mist: "#dfdce6",
};

const HOURS: readonly Hour[] = [
  { at: 0, ...firstLight },
  {
    at: 3,
    zenith: "#6fa7e2",
    high: "#b2d3f1",
    low: "#f1ead9",
    horizon: "#ffe3b8",
    glow: "#ffd28a",
    shadow: "#4f82bd",
    lit: "#bcd6ee",
    mist: "#eaeef4",
  },
  {
    at: 5.7,
    zenith: "#86b1e4",
    high: "#b9d3f0",
    low: "#eeeae6",
    horizon: "#fdeed6",
    glow: "#ffe9bd",
    shadow: "#6a92c3",
    lit: "#cbdcec",
    mist: "#f3f1ee",
  },
  {
    at: 7.8,
    zenith: "#7ca6de",
    high: "#b1cbec",
    low: "#efe6e2",
    horizon: "#fde3c4",
    glow: "#ffdca0",
    shadow: "#6187bb",
    lit: "#ccd8e8",
    mist: "#f5efea",
  },
  {
    at: 10.3,
    zenith: "#5f93d6",
    high: "#a9c3ea",
    low: "#f1d3c4",
    horizon: "#ffc48a",
    glow: "#ffae55",
    shadow: "#4d74a8",
    lit: "#d2c6c0",
    mist: "#f3dfcb",
  },
  {
    at: 13.2,
    zenith: "#3f61a4",
    high: "#7a8dc2",
    low: "#d9a6ae",
    horizon: "#ff9c70",
    glow: "#ff7f4a",
    shadow: "#33497f",
    lit: "#9d8fb6",
    mist: "#cfb0c0",
  },
  {
    at: 16,
    zenith: "#20386b",
    high: "#385890",
    low: "#6680b2",
    horizon: "#8d9cc4",
    glow: "#8d9cc4",
    shadow: "#1d315f",
    lit: "#46639a",
    mist: "#6d83b1",
  },
  {
    at: 17.1,
    zenith: "#41679f",
    high: "#7898c8",
    low: "#bcbdd4",
    horizon: "#f0bfa4",
    glow: "#ffa56a",
    shadow: "#335788",
    lit: "#7f9dc7",
    mist: "#b3bbd4",
  },
  { at: DURATION, ...firstLight },
];

const HOUR_TIMES = HOURS.map(({ at }) => at);
const SUNSET = 13.4;
const SUNRISE = 17;
const HORIZON = { evening: 640, morning: 640 } as const;
const NOON = -520;

export type Rgb = readonly [red: number, green: number, blue: number];

function channels(color: string): Rgb {
  const [red = 0, green = 0, blue = 0] = (color.match(/[\d.]+/gu) ?? []).map(Number);
  return [red / 255, green / 255, blue / 255];
}

export function toneAt(seconds: number, tone: Tone): Rgb {
  const time = Math.min(DURATION, Math.max(0, seconds));
  return channels(
    interpolateColors(
      time,
      HOUR_TIMES,
      HOURS.map((hour) => hour[tone]),
    ),
  );
}

export interface Sun {
  power: number;
  warmth: number;
  x: number;
  y: number;
}

export function sunAt(seconds: number): Sun {
  const isNextDay = seconds > (SUNSET + SUNRISE) / 2;
  const passed = isNextDay
    ? interpolate(seconds, [SUNRISE, DURATION], [-0.07, 0])
    : interpolate(seconds, [0, SUNSET], [0, 1]);
  const height = Math.sin(Math.PI * lerp(0.02, 0.985, passed));
  const above = Math.sign(height) * Math.abs(height) ** 1.5;
  const across = lerp(0.1, 0.9, ease.linear(passed));
  const evening = Math.min(1, Math.max(0, passed));

  return {
    power: isNextDay
      ? progress(seconds, { at: SUNRISE - 0.3, duration: 1.3, easing: ease.linear })
      : 1 - progress(seconds, { at: SUNSET - 0.5, duration: 1.1, easing: ease.linear }),
    warmth: Math.max(0, 1 - Math.max(0, above) * 1.25),
    x: across * FRAME.width,
    y: lerp(lerp(HORIZON.morning, HORIZON.evening, evening), NOON, above),
  };
}

export interface Shade {
  blur: number;
  color: string;
  opacity: number;
  x: number;
  y: number;
}

/** The shadow falls away from the sun: long and soft when it is low, short at noon. */
export function shadeAt(seconds: number): Shade {
  const { power, warmth, x } = sunAt(seconds);
  const across = x / FRAME.width;
  const [red, green, blue] = toneAt(seconds, "shadow").map((value) => Math.round(value * 90));

  return {
    blur: lerp(64, 110, warmth),
    color: `${red} ${green} ${blue}`,
    opacity: lerp(0.3, 0.46, warmth * power),
    x: lerp(74, -74, across) * lerp(0.35, 1, warmth) * power,
    y: lerp(40, 54, warmth),
  };
}
