import { Easing } from "remotion";
import { progress } from "../../kit/math/motion";
import { pen } from "./timeline";

export const CENTER = { x: -30, y: 100 };

const TURN_FROM = (25 * Math.PI) / 180;
const FULL_TURN = 2 * Math.PI;
const steady = Easing.bezier(0.38, 0.08, 0.6, 0.95);

export function sweepAngle(seconds: number): number {
  return (
    TURN_FROM +
    FULL_TURN * progress(seconds, { at: pen.sweep, duration: pen.sweepTime, easing: steady })
  );
}

export function ringRadius(angle: number): number {
  return 1 / Math.hypot(Math.cos(angle) / 650, Math.sin(angle) / 370);
}

export function sweptAt(angle: number): number {
  const target = TURN_FROM + ((((angle - TURN_FROM) % FULL_TURN) + FULL_TURN) % FULL_TURN);
  let early: number = pen.sweep;
  let late: number = pen.sweep + pen.sweepTime;

  for (let step = 0; step < 24; step += 1) {
    const middle = (early + late) / 2;

    if (sweepAngle(middle) < target) {
      early = middle;
    } else {
      late = middle;
    }
  }

  return late;
}
