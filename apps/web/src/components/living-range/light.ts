import { clamp, smoothstep, type Vec3, type Vec4 } from "./maths";
import type { SceneTheme } from "./steps";

type Curve<Value> = (position: number) => Value;

/** Rows of every curve: positions of the sun between night (0) and morning (1). */
const ROWS = [0, 0.3, 0.38, 0.455, 0.515, 0.56, 0.605, 0.64, 0.72, 0.85, 1];

/** A monotone cubic (Fritsch and Carlson): no value overshoots or changes speed abruptly. */
function curve(values: readonly number[]): Curve<number> {
  const last = ROWS.length - 1;
  const row = (index: number) => ROWS[index] ?? 0;
  const value = (index: number) => values[index] ?? 0;
  const width = (index: number) => row(index + 1) - row(index);
  const slope = (index: number) => (value(index + 1) - value(index)) / width(index);
  const tangents = ROWS.map((_, i) => {
    if (i === 0 || i === last) {
      return slope(i === 0 ? 0 : last - 1);
    }

    const before = slope(i - 1);
    const after = slope(i);

    if (before * after <= 0) {
      return 0;
    }

    const left = width(i - 1);
    const right = width(i);

    return (3 * (left + right)) / ((2 * right + left) / before + (right + 2 * left) / after);
  });

  return (position) => {
    let i = 0;

    while (i < last - 1 && position > row(i + 1)) {
      i++;
    }

    const t = (position - row(i)) / width(i);
    const u = 1 - t;

    return (
      value(i) * (1 + 2 * t) * u * u +
      (tangents[i] ?? 0) * width(i) * t * u * u +
      value(i + 1) * t * t * (3 - 2 * t) -
      (tangents[i + 1] ?? 0) * width(i) * t * t * u
    );
  };
}

function colourCurve(rows: readonly Vec3[]): Curve<Vec3> {
  const red = curve(rows.map((row) => row[0]));
  const green = curve(rows.map((row) => row[1]));
  const blue = curve(rows.map((row) => row[2]));

  return (position) => [red(position), green(position), blue(position)];
}

/** These follow the grade. */
const grades = {
  bank: curve([0, 0, 0.03, 0.1, 0.22, 0.34, 0.5, 0.75, 0.75, 0.3, 0]),
  banner: curve([0.25, 0.5, 0.75, 1, 0.9, 0.87, 0.9, 0.9, 0.87, 0.8, 0.6]),
  cirrus: curve([0.25, 0.8, 0.85, 0.7, 0.6, 0.6, 0.6, 0.55, 0.48, 0.45, 0.4]),
  contrast: curve([0.6, 0.55, 0.52, 0.5, 0.485, 0.475, 0.465, 0.46, 0.47, 0.52, 0.56]),
  darkerHigh: curve([0, 0.13, 0.16, 0.145, 0.1, 0.06, 0.03, 0.02, 0, 0, 0]),
  darkerLow: curve([0.1, 0.24, 0.27, 0.27, 0.22, 0.13, 0, 0, 0, 0, 0]),
  exposure: curve([0.12, 0.108, 0.111, 0.114, 0.117, 0.119, 0.123, 0.135, 0.24, 0.3, 0.33]),
  fog: curve([0.8, 0.82, 0.81, 0.77, 0.68, 0.61, 0.55, 0.48, 0.4, 0.36, 0.34]),
  haze: curve([0.05, 0.05, 0.048, 0.045, 0.043, 0.041, 0.04, 0.037, 0.031, 0.022, 0.015]),
  looseCloud: curve([0.55, 0.7, 0.6, 0.55, 0.85, 0.65, 0.45, 0.45, 0.45, 0.45, 0.1]),
  saturation: curve([1, 1.08, 1.1, 1.12, 1.12, 1.12, 1.12, 1.1, 1.02, 1, 1]),
  sea: curve([0.4, 0.42, 0.425, 0.45, 0.43, 0.43, 0.43, 0.425, 0.415, 0.4, 0.32]),
  skyHigh: curve([1, 1, 1, 1, 1.02, 1.04, 1.03, 1.03, 1, 1, 1]),
  skyLow: curve([1, 1, 1, 1, 1, 0.95, 0.85, 0.82, 0.95, 1, 1]),
  cirrusTint: colourCurve([
    [1.8, 0.5, 0.5],
    [1.75, 0.56, 0.5],
    [1.65, 0.64, 0.52],
    [1.5, 0.72, 0.55],
    [1.35, 0.78, 0.6],
    [1.25, 0.82, 0.66],
    [1.2, 0.86, 0.72],
    [1.15, 0.9, 0.8],
    [1.05, 1, 0.95],
    [1, 1, 1],
    [1, 1, 1],
  ]),
  crestGlow: colourCurve([
    [0, 0, 0],
    [2.2, 0.6, 0.4],
    [2.1, 0.55, 0.38],
    [1.6, 0.45, 0.3],
    [0.9, 0.35, 0.2],
    [0.5, 0.2, 0.1],
    [0.2, 0.08, 0.03],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]),
  fogTint: colourCurve([
    [1, 1, 1],
    [0.86, 0.98, 1.08],
    [0.72, 0.95, 1.18],
    [0.66, 0.92, 1.22],
    [0.78, 0.96, 1.14],
    [0.86, 0.98, 1.1],
    [0.92, 1, 1.06],
    [0.95, 1, 1.04],
    [1, 1, 1],
    [1, 1, 1],
    [1, 1, 1],
  ]),
  highSkyTint: colourCurve([
    [1, 1, 1],
    [0.95, 0.9, 1.12],
    [0.92, 0.88, 1.15],
    [0.88, 0.88, 1.15],
    [0.86, 0.9, 1.14],
    [0.85, 0.92, 1.12],
    [0.86, 0.94, 1.1],
    [0.9, 0.97, 1.06],
    [1, 1, 1],
    [1, 1, 1],
    [1, 1, 1],
  ]),
  horizonGlow: colourCurve([
    [0.5, 0.22, 0.08],
    [2.3, 0.7, 0.5],
    [2.1, 0.64, 0.5],
    [1.5, 0.5, 0.42],
    [1.1, 0.46, 0.3],
    [0.95, 0.42, 0.24],
    [0.75, 0.37, 0.2],
    [0.6, 0.32, 0.17],
    [0.41, 0.24, 0.12],
    [0.34, 0.21, 0.1],
    [0.3, 0.2, 0.1],
  ]),
  lowSkyTint: colourCurve([
    [1, 1, 1],
    [1.15, 0.9, 1],
    [1.25, 0.86, 0.95],
    [1.25, 0.86, 0.92],
    [1.15, 0.88, 0.9],
    [1.05, 0.9, 0.92],
    [1, 0.92, 0.95],
    [1, 0.95, 0.98],
    [1, 1, 1],
    [1, 1, 1],
    [1, 1, 1],
  ]),
  whiteBalance: colourCurve([
    [0.2, 0.8, 1.75],
    [0.36, 0.82, 1.6],
    [0.46, 0.84, 1.5],
    [0.56, 0.86, 1.42],
    [0.7, 0.885, 1.34],
    [0.82, 0.9, 1.29],
    [0.87, 0.92, 1.25],
    [0.9, 0.935, 1.21],
    [0.97, 0.97, 1.15],
    [1.02, 1, 1.1],
    [1.03, 1, 1.1],
  ]),
};

/** These follow the sun itself. */
const suns = {
  sunOnFog: curve([1, 0.95, 0.86, 0.77, 0.7, 0.66, 0.62, 0.62, 0.62, 0.62, 0.62]),
  sunStrength: curve([1, 3.1, 2.95, 2.85, 2.75, 2.7, 2.6, 2.2, 1.5, 1.3, 1.2]),
  sunTint: colourCurve([
    [1.3, 0.95, 1.05],
    [2.3, 0.78, 0.8],
    [2.2, 0.8, 0.72],
    [2.05, 0.86, 0.64],
    [1.6, 0.92, 0.63],
    [1.34, 0.93, 0.6],
    [1.28, 0.93, 0.57],
    [1.24, 0.93, 0.58],
    [1.1, 0.95, 0.77],
    [1.1, 0.95, 0.76],
    [1.08, 0.96, 0.78],
  ]),
};

/** Changes to the clear weather that the curves describe. */
export interface Weather {
  /** Added to the bank of fog between the two ranges. */
  readonly bank: number;
  /** Times the cloud that hangs off the summit. */
  readonly banner: number;
  /** Times the thin high cloud. */
  readonly cirrus: number;
  /** Times the brightness of everything, the sunlight included. */
  readonly exposure: number;
  /** Times the loose cloud in front of the faces. */
  readonly looseCloud: number;
  /** Added to the altitude of the sea of fog, in km. */
  readonly sea: number;
  /** Times the sunlight. */
  readonly sunlight: number;
}

export const clearWeather: Weather = {
  bank: 0,
  banner: 1,
  cirrus: 1,
  exposure: 1,
  looseCloud: 1,
  sea: 0,
  sunlight: 1,
};

export interface LightState {
  readonly grade: number;
  readonly sun: number;
  readonly theme: SceneTheme;
  readonly weather: Weather;
}

export function lightAt({ grade: gradePosition, sun: sunPosition, theme, weather }: LightState) {
  const sun = clamp(sunPosition);
  const grade = clamp(gradePosition);
  const dark = theme === "dark" ? 1 : 0;
  const deeper = (amount: number) => 1 + dark * (amount - 1);
  const tinted = (colour: Vec3, [r, g, b]: Vec3): Vec3 => [
    colour[0] * deeper(r),
    colour[1] * deeper(g),
    colour[2] * deeper(b),
  ];
  const elevation = -6 + 22.5 * sun - 6.5 * sun * sun;
  const nearFill: Vec4 = [0.975, 3.59, 0.14, 0.25];
  const crossingFill: Vec4 = [0.37, 4.5, 0.36, 0.5];

  return {
    azimuth: 82 + 1.05 * (elevation + 6),
    bank: grades.bank(grade) + weather.bank,
    banner: grades.banner(grade) * weather.banner,
    cirrus: grades.cirrus(grade) * weather.cirrus,
    cirrusTint: grades.cirrusTint(grade),
    contrast: grades.contrast(grade) + 0.1 * dark,
    crestGlow: grades.crestGlow(grade),
    darkerHigh: grades.darkerHigh(grade) + 0.14 * dark,
    darkerLow: grades.darkerLow(grade) + 0.2 * dark,
    elevation,
    exposure: grades.exposure(grade) * weather.exposure * deeper(0.5),
    fills: [nearFill, crossingFill],
    fillHeights: [
      0.07 * (1 - smoothstep(0.1, 0.42, grade)),
      0.13 * smoothstep(0.59, 0.62, grade) * smoothstep(0.72, 0.64, grade),
    ],
    fog: grades.fog(grade) * deeper(0.82),
    fogRelief: 1 + 0.35 * smoothstep(0.56, 0.6, grade) * smoothstep(0.74, 0.65, grade),
    fogTint: grades.fogTint(grade),
    grade,
    haze: grades.haze(grade),
    highSkyTint: grades.highSkyTint(grade),
    horizonGlow: grades.horizonGlow(grade),
    looseCloud: grades.looseCloud(grade) * weather.looseCloud,
    lowSkyTint: grades.lowSkyTint(grade),
    saturation: grades.saturation(grade) * deeper(1.12),
    sea: grades.sea(grade) + weather.sea,
    skyHigh: grades.skyHigh(grade) * deeper(0.78),
    skyLow: grades.skyLow(grade) * deeper(0.85),
    sun,
    /** The sunlight keeps the exposure of the sun's own position, however dark the grade still is. */
    sunExposure: grades.exposure(sun) * weather.exposure,
    sunOnFog: suns.sunOnFog(sun) * deeper(0.7),
    sunStrength: suns.sunStrength(sun) * weather.sunlight,
    sunTint: tinted(suns.sunTint(sun), [0.68, 0.5, 0.27]),
    whiteBalance: tinted(grades.whiteBalance(grade), [0.92, 1, 1.13]),
  };
}

export type SceneLight = ReturnType<typeof lightAt>;
