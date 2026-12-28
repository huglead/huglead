import { at, clamp, mix, smoothstep, type Vec2, type Vec4 } from "./maths";

export interface WindowSize {
  readonly height: number;
  readonly width: number;
}

export type MapSet = "phone" | "wide";
export type StillShape = "landscape" | "portrait";

const STAGE = { bottom: 886.9, middle: 720, side: 1419, top: 4.2 };
const SUMMIT: Vec2 = [1216.5, 152];
const WIDE_FROM = 1.25;
const PHONE_BELOW = 640;
const HEADING_DEPTH = 281;
/** How far the summit stays below the top of a narrow window, in css pixels, and of a very low one. */
const HEADING_CLEAR = 262;
const LOW_HEADING_CLEAR = 306;
const CIRRUS_GAP: Vec4 = [330, 520, 930, 1120];
const CIRRUS_EDGE = 150;
/** Half of the text column in css pixels. */
const HEADING_HALF = 330;

/** The part of the 1440 x 900 stage each still shows: x, y, width, height. */
export const stillRegions: Readonly<Record<StillShape, Vec4>> = {
  landscape: [10.5, -340, 1419, 1231.1],
  portrait: [10.5, -1000, 1419, 1891],
};

export function isTall({ height, width }: WindowSize): boolean {
  return width / height < WIDE_FROM;
}

export function isPhone(size: WindowSize): boolean {
  return size.width < PHONE_BELOW && isTall(size);
}

export function mapSetFor(size: WindowSize): MapSet {
  return isPhone(size) ? "phone" : "wide";
}

/** The part of the stage a window shows: x, y, width, height. */
export function frameFor(size: WindowSize): Vec4 {
  const { height, width } = size;
  const scale = Math.max(width / STAGE.side, height / STAGE.bottom);
  const narrow = 1 - smoothstep(1080, 1180, width);
  const clear = mix(LOW_HEADING_CLEAR, HEADING_CLEAR, smoothstep(430, 600, height));
  const lowered = Math.max(0, clear / scale - HEADING_DEPTH) * narrow;
  const wide: Vec4 = [
    STAGE.middle - width / scale / 2,
    STAGE.top - lowered,
    width / scale,
    height / scale,
  ];

  if (!isTall(size)) {
    return wide;
  }

  const phone = width < PHONE_BELOW;
  const summitLine = phone
    ? Math.max(Math.min(530, Math.max(424, 0.61 * height)), height - 643 * (width / 629))
    : 0.6 * height;
  const zoom = phone
    ? Math.min(width / 629, Math.max(width / 780, (height - summitLine) / 540))
    : width / 1242;
  const summitX = phone ? width / zoom - 213 : 1029;
  const summitY = phone ? summitLine : Math.max(summitLine, height - 735 * zoom);
  const tall: Vec4 = [SUMMIT[0] - summitX, SUMMIT[1] - summitY / zoom, width / zoom, height / zoom];
  const amount = phone ? 1 : 1 - smoothstep(0.85, WIDE_FROM, width / height);

  return [
    mix(wide[0], tall[0], amount),
    mix(wide[1], tall[1], amount),
    mix(wide[2], tall[2], amount),
    mix(wide[3], tall[3], amount),
  ];
}

/** Stage y of the text that stands on the sky. */
export interface TextHeights {
  /** The words above the card. */
  readonly sky: number;
  /** The bar at the top of the page. */
  readonly top: number;
}

export function textHeightsFor(size: WindowSize): TextHeights {
  const view = frameFor(size);
  const [words, bar] = size.width < PHONE_BELOW ? [190, 32] : [250, 40];
  const scale = view[2] / size.width;

  return { sky: view[1] + words * scale, top: view[1] + bar * scale };
}

/** Between which stage x the high clouds leave room for the heading: fading, clear, clear, fading. */
export function cirrusGapFor(size: WindowSize): Vec4 {
  const narrow = isTall(size) ? 0 : 1 - smoothstep(1080, 1180, size.width);
  const half = HEADING_HALF * (frameFor(size)[2] / size.width);
  const [fadeIn, from, to, fadeOut] = CIRRUS_GAP;

  return [
    mix(fadeIn, STAGE.middle - half - CIRRUS_EDGE, narrow),
    mix(from, STAGE.middle - half, narrow),
    mix(to, STAGE.middle + half, narrow),
    mix(fadeOut, STAGE.middle + half + CIRRUS_EDGE, narrow),
  ];
}

export function stillShapeFor(size: WindowSize): StillShape {
  const [, top] = frameFor(size);

  return isTall(size) || top < stillRegions.landscape[1] ? "portrait" : "landscape";
}

/** Stage y of the first rock below the sky, every 30 px from the left. */
const SKYLINE = [
  397, 407, 383, 345, 327, 295, 251, 226, 227, 240, 293, 317, 314, 328, 335, 366, 401, 432, 451,
  476, 495, 484, 475, 460, 456, 453, 439, 453, 465, 472, 457, 430, 387, 361, 333, 305, 275, 233,
  203, 159, 151, 150, 188, 251, 287, 308, 319, 355, 375,
];
const SKYLINE_STEP = 30;
/** Stage y up to which the golden fog climbs. */
const FOG_LINE = 520;

/** The space a button leaves around its words, and the height of a line of them, in css pixels. */
const BUTTON_PADDING = 12;
const LINE = 20;

function skylineAt(x: number): number {
  const along = clamp(x / SKYLINE_STEP, 0, SKYLINE.length - 1);
  const before = Math.floor(along);

  return mix(at(SKYLINE, before), at(SKYLINE, Math.ceil(along)), along - before);
}

/** Whether a box is so high up that no fog gets there. */
export function standsAboveFog(box: Vec4, view: Vec4, size: WindowSize): boolean {
  return view[1] + (box[1] + box[3] / 2) * (view[2] / size.width) < FOG_LINE;
}

/** Whether the words of a button have only sky behind them. The box is in css pixels: x, y, width, height. */
export function standsOnSky(box: Vec4, view: Vec4, size: WindowSize): boolean {
  const scale = view[2] / size.width;
  const [x, y, width, height] = box;
  const bottom = view[1] + (y + height / 2 + LINE / 2) * scale;
  const from = view[0] + (x + BUTTON_PADDING) * scale;
  const to = view[0] + (x + width - BUTTON_PADDING) * scale;
  const rocks = SKYLINE.filter((_, i) => i * SKYLINE_STEP > from && i * SKYLINE_STEP < to);

  return bottom < Math.min(skylineAt(from), skylineAt(to), ...rocks);
}
