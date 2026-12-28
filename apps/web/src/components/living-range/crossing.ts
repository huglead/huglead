import type { TextHeights } from "./frame";
import { clamp, mix } from "./maths";
import { inksOn, type InkZone, type SceneInk, type StillPicture } from "./steps";
import { washHalosFor } from "./wash";

/**
 * White text and dark text need opposite skies, and between them lies a light that carries neither.
 * `from` is the last light that carries white text by itself, `to` the first one that carries dark
 * text. At `flip` both need the same help.
 */
export interface Crossing {
  readonly flip: number;
  readonly from: number;
  readonly to: number;
}

/** The sky is darker further up, so text there changes its ink later than text further down. */
export interface SkyCrossing extends Crossing {
  /** How much later at the top of a phone's tall sky. */
  readonly later: number;
  /** How much sooner just above the card of a wide window. */
  readonly sooner: number;
}

/** How far each zone is from a light for white text (0) to one for dark text (1). */
export type SceneWay = Readonly<Record<InkZone, number>>;

export interface TextLook {
  /** The opacity of the soft shade or light behind the text: 0 wherever the scene carries it. */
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

/** Where text at a height on the stage changes its ink. */
export function crossingAt(
  height: number,
  { flip, from, later, sooner, to }: SkyCrossing,
): Crossing {
  const shift = later * clamp((-430 - height) / 210) - sooner * clamp((height - 40) / 210) ** 2;

  return { flip: flip + shift, from: from + shift, to: to + shift };
}

/** The halo is strongest where the ink changes, and the two change in the same frame. */
export function lookOf(zone: InkZone, way: number): TextLook {
  return {
    halo: STRONGEST_HALO[zone] * (1 - Math.abs(way - HALFWAY) / HALFWAY),
    ink: way < HALFWAY ? "light" : "dark",
  };
}

/**
 * How much of the backing below the card is mist: a little of it already brightens more than the rest
 * of the shadow darkens.
 */
export function mistAt(way: number): number {
  return way ** 3;
}

export function isCrossing(way: SceneWay): boolean {
  return Object.values(way).some((part) => part > 0 && part < 1);
}

/** On stills the light is the share of the brighter picture in the fade. */
const STILL_GROUND_CROSSING: Crossing = { flip: 0.67, from: 0.42, to: 0.93 };
const STILL_SKY_CROSSING: SkyCrossing = {
  flip: 0.495,
  from: 0.28,
  later: 0.085,
  sooner: 0.18,
  to: 0.745,
};

export interface SeenPicture {
  /** How far it has faded in over what lies below it. */
  readonly amount: number;
  /** Only its colours are there, because its file isn't. */
  readonly isBare: boolean;
  readonly picture: StillPicture;
}

export interface SeenLight {
  /** The halo that text needs on bare colours. */
  readonly help: SceneWay;
  readonly way: SceneWay;
}

export interface StillLight extends SeenLight {
  /** How much of what is seen comes from a file, and not from bare colours. */
  readonly drawn: number;
}

interface PlacesOnStills {
  /** What stands behind the button below the card once a file is here. Bare colours have no rock. */
  readonly below: InkZone;
  readonly heights: TextHeights;
}

/** What pictures that lie over each other, the lowest first, mean for the text on them. */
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
