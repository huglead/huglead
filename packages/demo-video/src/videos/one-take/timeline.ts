import { clickTime, type CursorStops } from "../../kit/math/cursor";
import { progress } from "../../kit/math/motion";
import { along, swell, type Path } from "./path";

export const DURATION = 18;
export const FRAME = { height: 1080, width: 1920 } as const;

/** Everything in the scene is measured in the app's own pixels. The camera does the enlarging. */
export const CARD = { form: 204, line: 76, radius: 18, width: 640 } as const;
export const ROW = { height: 105, pad: 16, side: 28, top: 12 } as const;
export const POST = { height: 224, radius: 18, width: 322 } as const;
export const PANEL = { message: 181, radius: 18, why: 95, width: 396, x: 455, y: 144 } as const;

export const at = {
  field: 0.5,
  paste: 0.75,
  analyze: 2.05,
  search: 2.25,
  rows: [2.8, 3.12, 3.44, 3.76],
  pick: 4.7,
  open: 4.99,
  words: 4.89,
  ask: 7,
  truck: 8.1,
  panel: 8.2,
  light: 9.35,
  push: 10.8,
  copy: 12.5,
  sent: 13.8,
  home: 15.2,
} as const;

export const clicked = {
  field: clickTime({ at: at.field }),
  analyze: clickTime({ at: at.analyze }),
  pick: clickTime({ at: at.pick }),
  copy: clickTime({ at: at.copy }),
  sent: clickTime({ at: at.sent }),
} as const;

export const TAKE = { home: 2.75, open: 1.15, push: 1.2, truck: 1.75 } as const;

type Carry = Record<"x", number>;

/** From her post on, the camera and the sheets travel along the valley together. */
const CARRY: Path<Carry> = {
  from: { x: 0 },
  legs: [
    { at: 5.8, easing: swell, take: 2.8, to: { x: 150 } },
    { at: at.truck, take: TAKE.truck, to: { x: 705 } },
    { at: at.home, easing: swell, take: TAKE.home, to: { x: 0 } },
  ],
};

type Shot = Record<"depth" | "x" | "y", number>;

const zoom = Math.log;

const SHOTS: Path<Shot> = {
  from: { depth: zoom(1.85), x: 0, y: 8 },
  legs: [
    { at: 0.2, take: 1.6, to: { depth: zoom(2.75), y: 62 } },
    { at: 2.4, take: 1.7, to: { depth: zoom(3.35), x: -112, y: 120 } },
    { at: 3.6, easing: swell, take: 1.6, to: { depth: zoom(3.5), y: 150 } },
    { at: at.open - 0.1, take: 1.25, to: { depth: zoom(3.2), x: -139, y: 235 } },
    { at: 6.2, easing: swell, take: 2.4, to: { depth: zoom(3.42) } },
    { at: at.truck, take: TAKE.truck, to: { depth: zoom(3.08), x: -145, y: 205 } },
    { at: 9.6, easing: swell, take: 1.6, to: { depth: zoom(3.14) } },
    { at: at.push, take: TAKE.push, to: { depth: zoom(4.28), x: -52, y: 257 } },
    { at: 12.2, easing: swell, take: 2.8, to: { depth: zoom(4.42) } },
    { at: at.home, easing: swell, take: TAKE.home, to: { depth: zoom(1.85), x: 0, y: 8 } },
  ],
};

/** On the way home the camera rises: the sent message sinks out of the frame, the next website follows. */
export const RISE = 470;

export function riseAt(seconds: number): number {
  return RISE * progress(seconds, { at: at.home, duration: TAKE.home, easing: swell });
}

export interface CameraPose {
  x: number;
  y: number;
  zoom: number;
}

export function carryAt(seconds: number): number {
  return along(CARRY, seconds).x;
}

export function cameraPose(seconds: number): CameraPose {
  const { depth, x, y } = along(SHOTS, seconds);
  return { x: x + carryAt(seconds), y, zoom: Math.exp(depth) };
}

/** Points move with the travelling frame, so a resting cursor stays put on the screen. */
export const STOPS: CursorStops = [
  { at: 0, x: 262, y: 236 },
  { at: at.field, bow: 0.08, press: true, travel: 0.5, x: -60, y: 92 },
  { at: at.analyze, bow: 0.08, press: true, travel: 0.6, x: 262, y: 98 },
  { at: 3.7, bow: 0.05, travel: 1.1, x: 92, y: 244 },
  { at: at.pick, bow: 0.08, press: true, travel: 0.7, x: 54, y: 190 },
  { at: 6.3, bow: 0.05, travel: 1.2, x: 42, y: 318 },
  { at: 9.6, bow: 0.05, travel: 1.2, x: 26, y: 350 },
  { at: at.copy, bow: 0.08, press: true, travel: 0.9, x: -180, y: 301 },
  { at: at.sent, bow: 0.06, press: true, travel: 0.9, x: 84, y: 301 },
  { at: 14.7, bow: 0.04, travel: 0.6, x: 138, y: 336 },
  { at: at.home + TAKE.home, bow: 0, travel: TAKE.home, x: 262, y: 236 },
];

type PostPose = Record<"scale" | "x" | "y", number>;

export const POST_PATH: Path<PostPose> = {
  from: { scale: 1, x: -300, y: 96 },
  legs: [
    { at: at.truck, take: TAKE.truck, to: { scale: 0.62, x: -444, y: 84 } },
    { at: at.push, take: TAKE.push, to: { scale: 0.56, x: -540, y: 84 } },
  ],
};

export function part(amount: number, from: number, until: number): number {
  return Math.min(1, Math.max(0, (amount - from) / (until - from)));
}
