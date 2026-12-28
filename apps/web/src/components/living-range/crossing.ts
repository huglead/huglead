import type { TextHeights } from "./frame";
import { clamp, mix } from "./maths";
import { inksOn, type InkZone, type SceneInk, type StillPicture } from "./steps";
import { washHalosFor } from "./wash";

export interface Crossing {
  readonly flip: number;
  readonly from: number;
  readonly to: number;
}

export interface SkyCrossing extends Crossing {
  readonly later: number;
  readonly sooner: number;
}

export type SceneWay = Readonly<Record<InkZone, number>>;

export interface TextLook {
  readonly halo: number;
  readonly ink: SceneInk;
}

export type SceneText = Readonly<Record<InkZone, TextLook>>;

const HALFWAY = 0.5;
const STRONGEST_HALO: Readonly<Record<InkZone, number>> = { ground: 0.34, sky: 0.13, top: 0.13 };

export function wayAcross(light: number, { flip, from, to }: Crossing): number {
  return light < flip
    ? HALFWAY * clamp((light - from) / (flip - from))
    : HALFWAY + HALFWAY * clamp((light - flip) / (to - flip));
}

export function crossingAt(
  height: number,
  { flip, from, later, sooner, to }: SkyCrossing,
): Crossing {
  const shift = later * clamp((-430 - height) / 210) - sooner * clamp((height - 40) / 210) ** 2;

  return { flip: flip + shift, from: from + shift, to: to + shift };
}

export function lookOf(zone: InkZone, way: number): TextLook {
  return {
    halo: STRONGEST_HALO[zone] * (1 - Math.abs(way - HALFWAY) / HALFWAY),
    ink: way < HALFWAY ? "light" : "dark",
  };
}

export function mistAt(way: number): number {
  return way ** 3;
}

export function isCrossing(way: SceneWay): boolean {
  return Object.values(way).some((part) => part > 0 && part < 1);
}

const STILL_GROUND_CROSSING: Crossing = { flip: 0.67, from: 0.42, to: 0.93 };
const STILL_SKY_CROSSING: SkyCrossing = {
  flip: 0.495,
  from: 0.28,
  later: 0.085,
  sooner: 0.18,
  to: 0.745,
};

export interface SeenPicture {
  readonly amount: number;
  readonly isBare: boolean;
  readonly picture: StillPicture;
}

export interface SeenLight {
  readonly help: SceneWay;
  readonly way: SceneWay;
}

export interface StillLight extends SeenLight {
  readonly drawn: number;
}

interface PlacesOnStills {
  readonly below: InkZone;
  readonly heights: TextHeights;
}

export function lightOnStills(
  pictures: readonly SeenPicture[],
  { below, heights }: PlacesOnStills,
): StillLight {
  const onSky = crossingAt(heights.sky, STILL_SKY_CROSSING);
  const text = (name: InkZone, behind: InkZone, crossing: Crossing) => {
    let help = 0;
    let share = 0;

    for (const { amount, isBare, picture } of pictures) {
      const ink = inksOn(picture)[isBare ? name : behind];

      help = mix(help, isBare ? washHalosFor(picture)[name] : 0, amount);
      share = mix(share, ink === "dark" ? 1 : 0, amount);
    }

    return { help, way: wayAcross(share, crossing) };
  };
  const ground = text("ground", below, below === "ground" ? STILL_GROUND_CROSSING : onSky);
  const sky = text("sky", "sky", onSky);
  const top = text("top", "top", crossingAt(heights.top, STILL_SKY_CROSSING));

  return {
    drawn: pictures.reduce((share, { amount, isBare }) => mix(share, isBare ? 0 : 1, amount), 0),
    help: { ground: ground.help, sky: sky.help, top: top.help },
    way: { ground: ground.way, sky: sky.way, top: top.way },
  };
}
