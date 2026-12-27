import { Easing } from "remotion";
import type { CursorStops } from "../../kit/math/cursor";
import { progress } from "../../kit/math/motion";
import { clamp } from "./clamp";
import { COPY, FIELD, SEND } from "./stage";

export const DURATION = 13.4;

export const STOP_AT = 2.2;
export const MARK_AT = 2.35;
export const HONK_AT = 3.7;
export const WRITE_AT = 3.85;
export const COPY_AT = 6.35;
export const DRAG = { at: 7, duration: 1.4 };
export const PASTE_AT = 9;
export const SEND_AT = 9.95;
const LEAVE_AT = 11.05;
export const HITCH_AT = 12.45;

export const DESK_ANGLE = 61;
const TURN = 360;
const START = 0.85;
const BRAKE = 0.75;

function eased(x: number): number {
  const t = clamp(x);
  return t ** 3 - t ** 4 / 2;
}

/** Speeds up, cruises and brakes; the way still to go is what the cruise covers. */
function cruise(seconds: number): number {
  const total = DURATION + STOP_AT - LEAVE_AT;
  const reach = total - START / 2 - BRAKE / 2;
  const gone = clamp(seconds / total) * total;
  const starting = START * eased(gone / START);
  const steady = Math.max(0, Math.min(gone, total - BRAKE) - START);
  const braking = gone > total - BRAKE ? BRAKE * (0.5 - eased((total - gone) / BRAKE)) : 0;
  return (starting + steady + braking) / reach;
}

const FLING = Easing.bezier(0.4, 0, 0.15, 1);

/** The angle of the planet that is under the words. It turns once per loop. */
export function planetAt(seconds: number): number {
  const fling = progress(seconds, { ...DRAG, easing: FLING });
  const drive = (time: number) => (TURN - DESK_ANGLE) * cruise(time - LEAVE_AT);

  if (seconds < STOP_AT) {
    return DESK_ANGLE + drive(seconds + DURATION) - TURN;
  }

  return DESK_ANGLE * fling + (seconds > LEAVE_AT ? drive(seconds) : 0);
}

export function isDriving(seconds: number): boolean {
  return seconds < STOP_AT || seconds > HITCH_AT;
}

/** Where the lorry stands, in degrees to the right of the words. */
export function lorryAt(seconds: number): number | null {
  if (seconds > HITCH_AT - 0.75) {
    return -46 * (1 - progress(seconds, { at: HITCH_AT - 0.75, duration: 0.75, easing: CATCH_UP }));
  }

  return seconds < STOP_AT ? 0 : -planetAt(seconds);
}

const CATCH_UP = Easing.bezier(0.2, 0.6, 0.3, 1);

/** A damped nod after every jolt: the brake, the horn and the hitch. */
export function joltAt(seconds: number): number {
  return [
    { at: STOP_AT - 0.12, size: 1 },
    { at: HONK_AT, size: 0.8 },
    { at: HITCH_AT - 0.08, size: -0.9 },
  ].reduce((sum, { at, size }) => {
    const since = seconds - at;
    return since < 0 ? sum : sum + size * Math.exp(-5 * since) * Math.sin(19 * since);
  }, 0);
}

const TIP = { copy: { x: COPY.x + 62, y: COPY.y + 14 }, send: { x: SEND.x + 26, y: SEND.y + 30 } };

export const CURSOR_STOPS: CursorStops = [
  { at: 0, x: 2020, y: 1000 },
  { at: COPY_AT - 0.15, bow: 0.2, press: true, travel: 0.85, ...TIP.copy },
  { at: DRAG.at, bow: -0.18, press: true, travel: 0.42, x: 1440, y: 800 },
  { at: DRAG.at + 0.95, bow: 0.05, travel: 0.92, x: 560, y: 820 },
  { at: PASTE_AT - 0.15, bow: 0.2, press: true, travel: 0.5, x: FIELD.x + 235, y: FIELD.y + 26 },
  { at: SEND_AT - 0.15, bow: 0.3, press: true, travel: 0.4, ...TIP.send },
  { at: SEND_AT + 1.2, bow: -0.2, travel: 0.6, x: 2020, y: 900 },
];
