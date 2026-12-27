import { beat, ease, pressAt, progress } from "./motion";

export interface CursorStop {
  at: number;
  bow?: number;
  press?: boolean;
  travel?: number;
  x: number;
  y: number;
}

export type CursorStops = readonly [CursorStop, ...CursorStop[]];

export interface CursorPose {
  press: number;
  rotation: number;
  x: number;
  y: number;
}

const ARROW_HEADING = (-3 * Math.PI) / 4;
const MAX_TURN = 60;
const FULL_TURN_DISTANCE = 240;

export function clickTime({ at }: Pick<CursorStop, "at">): number {
  return at + beat.settle;
}

export function cursorAt(stops: CursorStops, seconds: number): CursorPose {
  const press = Math.max(
    ...stops.map((stop) => (stop.press ? pressAt(seconds, clickTime(stop)) : 0)),
  );
  let [from] = stops;

  for (const stop of stops.slice(1)) {
    const { at, bow = 0.16, travel = beat.cursor } = stop;

    if (seconds < at - travel) {
      break;
    }

    if (seconds < at) {
      const amount = progress(seconds, { at: at - travel, duration: travel, easing: ease.travel });
      const dx = stop.x - from.x;
      const dy = stop.y - from.y;
      const middleX = from.x + dx / 2 - dy * bow;
      const middleY = from.y + dy / 2 + dx * bow;
      const rest = 1 - amount;
      const speedX = 2 * rest * (middleX - from.x) + 2 * amount * (stop.x - middleX);
      const speedY = 2 * rest * (middleY - from.y) + 2 * amount * (stop.y - middleY);
      const turn =
        Math.sin(Math.atan2(speedY, speedX) - ARROW_HEADING) *
        Math.min(1, Math.hypot(dx, dy) / FULL_TURN_DISTANCE);

      return {
        press,
        rotation: MAX_TURN * turn * 4 * amount * rest,
        x: rest * rest * from.x + 2 * rest * amount * middleX + amount * amount * stop.x,
        y: rest * rest * from.y + 2 * rest * amount * middleY + amount * amount * stop.y,
      };
    }

    from = stop;
  }

  return { press, rotation: 0, x: from.x, y: from.y };
}
