import { Easing } from "remotion";
import { ease, lerp, pressAt, progress, springAt } from "../../kit/math/motion";

export const DURATION = 17;

export const COLUMNS = 6;
export const ROWS = 5;
const PITCH = { x: 3.1, y: 3.7 };

export interface Point {
  x: number;
  y: number;
}

export interface Pose extends Point {
  z: number;
}

export function windowCentre(column: number, row: number): Point {
  return { x: (column - (COLUMNS - 1) / 2) * PITCH.x, y: (1 - row) * PITCH.y };
}

export const ASKER = { column: 3, row: 1, ...windowCentre(3, 1) };

/** Your laptop's screen, a hole in the baked mesh. Same numbers as `SCREEN` in bake/scene.py. */
export const SCREEN = { height: 0.25, width: 0.4, x: 0.3, y: -5.908, z: 26.8 };

export const time = {
  arrive: 0.3,
  copy: 10.95,
  crowd: 2.25,
  drop: 13.3,
  enterReply: 14.85,
  found: 6.4,
  laptop: 7.3,
  reAsk: 15.73,
  sweep: 4.5,
} as const;

interface Shot extends Pose {
  at: number;
  move: number;
}

const close: Pose = { x: -1.1, y: 0.05, z: 10.6 };
const { arrive } = time;

const glide = Easing.bezier(0.5, 0, 0.22, 1);

const shots: readonly Shot[] = [
  { at: arrive, move: 4.3, x: 0, y: 1.25, z: 24.6 },
  { at: time.laptop - 0.2, move: 1.5, x: -0.6, y: -3.98, z: 25 },
  { at: time.copy + 0.42, move: 2, x: 2.2, y: -0.45, z: 14.2 },
  { at: time.enterReply + 0.1, move: 1.65, ...close },
];

/** Depth moves in log space: the picture then grows or shrinks at a constant pace. */
const NEAR_FACADE = 1;

export function cameraAt(seconds: number): Pose {
  let pose = close;

  for (const { at, move, x, y, z } of shots) {
    const along = progress(seconds, { at, duration: move, easing: ease.travel });
    pose = {
      x: lerp(pose.x, x, along),
      y: lerp(pose.y, y, along),
      z:
        NEAR_FACADE +
        (pose.z - NEAR_FACADE) * ((z - NEAR_FACADE) / (pose.z - NEAR_FACADE)) ** along,
    };
  }

  const breath = Math.sin((2 * Math.PI * seconds) / DURATION);
  return { ...pose, z: pose.z * (1 - breath * 0.012) };
}

const BELOW = 0.42;
const SINK = { at: time.copy + 0.36, duration: 0.85 };

/** Where the lens is in your room. Null while the laptop is below the frame. */
export function deskAt(seconds: number): Pose | null {
  const rise = progress(seconds, { at: time.laptop, duration: 1.05, easing: glide });
  const sink = progress(seconds, { ...SINK, easing: Easing.bezier(0.6, 0, 0.7, 0.6) });

  if (rise === 0 || sink === 1) {
    return null;
  }

  const nearer = progress(seconds, {
    at: time.laptop,
    duration: SINK.at + SINK.duration - time.laptop,
    easing: Easing.bezier(0.2, 0.3, 0.6, 1),
  });
  return {
    x: SCREEN.x,
    y: SCREEN.y + 0.0525 + BELOW * (1 - rise + sink),
    z: SCREEN.z + lerp(0.56, 0.495, nearer),
  };
}

const FOCAL = 1080 / 2 / Math.tan((15 * Math.PI) / 180);

export interface Projected extends Point {
  scale: number;
}

export function project(point: Pose, camera: Pose): Projected {
  const scale = FOCAL / (camera.z - point.z);
  return {
    scale,
    x: 960 + (point.x - camera.x) * scale,
    y: 540 - (point.y - camera.y) * scale,
  };
}

/** The inverse of `project` at a chosen distance in front of the camera. */
export function unproject({ x, y }: Point, distance: number, camera: Pose): Pose {
  const scale = FOCAL / distance;
  return {
    x: camera.x + (x - 960) / scale,
    y: camera.y - (y - 540) / scale,
    z: camera.z - distance,
  };
}

function flickerOn(seconds: number, at: number): number {
  const since = seconds - at;

  if (since < 0) {
    return 0;
  }

  return since < 0.05 ? 0.7 : since < 0.1 ? 0.25 : progress(since, { at: 0.1, duration: 0.3 });
}

export interface Pool extends Point {
  radius: number;
}

const SWEEP = { at: time.sweep, duration: 1.4, easing: Easing.bezier(0.3, 0.1, 0.55, 1) };
const sweepX = (seconds: number) => lerp(-15.5, 9.4, progress(seconds, SWEEP));

/** Huglead's light on the wall: across the whole street once, then back to the one who asks. */
export function poolAt(seconds: number): Pool {
  const back = progress(seconds, { at: time.sweep + 1.2, duration: 0.85, easing: ease.travel });
  return {
    radius: lerp(5.2, 3.7, back),
    x: lerp(sweepX(seconds), -0.7, back),
    y: lerp(0.1, 0.5, back) - 1.1 * Math.sin(Math.PI * back),
  };
}

/** The moment the light reaches a window. */
export function noiseOff(column: number, row: number): number {
  const { x, y } = windowCentre(column, row);
  let seconds = SWEEP.at;

  while (sweepX(seconds) < x - 0.6 && seconds < SWEEP.at + SWEEP.duration) {
    seconds += 1 / 60;
  }

  return seconds + Math.abs(y) * 0.012;
}

/** 0 while Huglead looks, 1 once it has found the question. */
export const foundAt = (seconds: number) =>
  progress(seconds, { at: time.found - 0.35, duration: 0.6, easing: ease.travel });

/** The light goes home when you carry the answer over. */
export const lightLeft = (seconds: number) =>
  1 - progress(seconds, { at: time.copy + 0.5, duration: 0.7, easing: ease.travel });

export function noiseOn(column: number, row: number): number {
  const { x, y } = windowCentre(column, row);
  const far = Math.hypot(x - ASKER.x, y - ASKER.y);
  return time.crowd + far * 0.15 + ((column * 7 + row * 5) % 4) * 0.06;
}

const { enterReply, reAsk } = time;

/** The asker's lamp: brighter when the answer goes in, one dip, and on again for the next question. */
function askerLamp(seconds: number): number {
  const thanked = 0.45 * progress(seconds, { at: enterReply + 0.22, duration: 0.25 });
  const dip = progress(seconds, { at: enterReply + 0.56, duration: 0.13, easing: ease.exit });
  const again = flickerOn(seconds, reAsk);
  return seconds < reAsk ? (1 + thanked) * (1 - 0.88 * dip) : 0.12 + 0.88 * again;
}

export function lampLevels(seconds: number): number[] {
  return Array.from({ length: COLUMNS * ROWS }, (_, index) => {
    const column = index % COLUMNS;
    const row = Math.floor(index / COLUMNS);

    if (column === ASKER.column && row === ASKER.row) {
      return askerLamp(seconds);
    }

    const on = flickerOn(seconds, noiseOn(column, row) - 0.12);
    const off = progress(seconds, {
      at: noiseOff(column, row),
      duration: 0.12,
      easing: ease.linear,
    });
    return on * (1 - off) * (0.78 + 0.07 * ((column * 5 + row * 3) % 4));
  });
}

/** The question grows while the street is quiet, and pops up anew at the end. */
export function questionScale(seconds: number): number {
  const grown =
    0.42 * springAt(seconds, time.found, "physical") -
    0.42 * progress(seconds, { at: time.laptop - 0.2, duration: 1.4, easing: ease.travel }) -
    0.18 * progress(seconds, { at: time.copy + 0.5, duration: 1.8, easing: ease.travel });
  const gone = progress(seconds, { at: enterReply + 0.42, duration: 0.2, easing: ease.exit });
  const settled = progress(seconds, { at: DURATION - 0.5, duration: 0.42, easing: ease.linear });
  const again = lerp(springAt(seconds, reAsk + 0.05, "physical"), 1, settled);
  const breath = 1 + 0.005 * Math.sin((2 * Math.PI * 4 * seconds) / DURATION);
  return breath * (seconds < reAsk ? (1 + grown) * (1 - gone) : again);
}

export const copyPress = (seconds: number) => pressAt(seconds, time.copy);
