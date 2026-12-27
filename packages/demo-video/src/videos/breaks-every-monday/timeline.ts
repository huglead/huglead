import { clickTime, cursorAt, type CursorStop, type CursorStops } from "../../kit/math/cursor";
import { loopWave } from "../../kit/math/loop";
import { checkedHold, ease, lerp, progress } from "../../kit/math/motion";
import { COPY_POINT } from "./card-layout";
import { script, type Line } from "./script";
import { COLLAPSE_LEAD_IN } from "./tiles";

export const DURATION = 17;

export interface Act {
  copyAt: number;
  findAt: number;
  flipAt: number;
  leaveAt: number;
  line: Line;
  markAt: number;
}

export const FLIP_SECONDS = 0.6;
export const MARK_SECONDS = 0.45;
export const FEED = { rise: 1500, scale: 0.46, seconds: 0.62 } as const;
export const CATCH_SECONDS = 0.44;
const GROW_SECONDS = 0.42;
const LEAVE_SECONDS = 0.55;
const LIFT = 930;

export const rachel: Act = {
  copyAt: 4.5,
  findAt: -1.25,
  flipAt: 2.25,
  leaveAt: 5,
  line: script.rachel,
  markAt: 1.4,
};

export const megan: Act = {
  copyAt: 9.7,
  findAt: 5.05,
  flipAt: 7.7,
  leaveAt: 10.2,
  line: script.megan,
  markAt: 6.8,
};

export const greg: Act = {
  copyAt: 15.2,
  findAt: 10.25,
  flipAt: 13.05,
  leaveAt: 15.7,
  line: script.greg,
  markAt: 12.15,
};

export const acts: readonly Act[] = [rachel, megan, greg];

export const props = {
  cityIn: 9.95,
  cityOut: 15.6,
  firstBalloon: 4.95,
  gather: rachel.flipAt + 0.6,
  letGo: megan.flipAt + 0.3,
  pins: 10.95,
  secondBalloon: 6.4,
  shelfOut: 4.95,
  tangle: 10.25,
  untangle: greg.flipAt + 0.2,
  wallReady: DURATION - COLLAPSE_LEAD_IN,
} as const;

for (const { findAt, flipAt, leaveAt, line } of acts) {
  const turned = flipAt + FLIP_SECONDS / 2;
  checkedHold(`${line.intro} ${line.ask}`, turned - findAt - CATCH_SECONDS - 0.1);
  checkedHold(line.reply, leaveAt + 0.2 - turned);
}

function stopsOf({ copyAt, leaveAt }: Act): CursorStop[] {
  return [
    { at: copyAt - 1.2, travel: 0.01, x: 1700, y: 1240 },
    { at: copyAt, press: true, travel: 0.75, ...COPY_POINT },
    {
      at: leaveAt + LEAVE_SECONDS,
      bow: 0,
      travel: LEAVE_SECONDS,
      x: COPY_POINT.x + 60,
      y: COPY_POINT.y - LIFT,
    },
  ];
}

export const CURSOR_STOPS: CursorStops = [
  { at: 0, x: 1700, y: 1240 },
  ...acts.flatMap(stopsOf),
  { at: DURATION - 0.3, travel: 0.01, x: 1700, y: 1240 },
];

export interface CardState {
  copied: boolean;
  flip: number;
  lean: number;
  line: Line;
  marked: number;
  scale: number;
  x: number;
  y: number;
}

function knock(seconds: number, at: number): number {
  const since = Math.max(0, seconds - at);
  return Math.exp(-5.5 * since) * Math.sin(15 * since);
}

export function feedRise(act: Act, seconds: number): number {
  return lerp(
    FEED.rise,
    0,
    progress(seconds, { at: act.findAt, duration: FEED.seconds, easing: ease.travel }),
  );
}

export function cardOf(act: Act, seconds: number): CardState | null {
  const { copyAt, findAt, flipAt, leaveAt, line, markAt } = act;

  if (seconds < findAt || seconds > leaveAt + LEAVE_SECONDS) {
    return null;
  }

  const grown = progress(seconds, {
    at: findAt + CATCH_SECONDS,
    duration: GROW_SECONDS,
    easing: ease.panel,
  });
  const held = seconds < leaveAt ? COPY_POINT : cursorAt(CURSOR_STOPS, seconds);
  const lifted = progress(seconds, { at: leaveAt, duration: LEAVE_SECONDS, easing: ease.travel });
  const caught = knock(seconds, findAt + CATCH_SECONDS);
  const nudged = knock(seconds, props.secondBalloon + 0.5);
  const calm = progress(seconds, { at: findAt, duration: 1 });

  return {
    copied: seconds >= clickTime({ at: copyAt }),
    flip: progress(seconds, { at: flipAt, duration: FLIP_SECONDS, easing: ease.travel }),
    lean:
      5 * lifted -
      4 * caught -
      2.2 * nudged +
      0.25 * calm * loopWave(seconds, DURATION, { cycles: 4 }),
    line,
    marked: progress(seconds, { at: markAt, duration: MARK_SECONDS, easing: ease.travel }),
    scale: lerp(FEED.scale, 1, grown),
    x: held.x - COPY_POINT.x - 26 * nudged,
    y:
      feedRise(act, seconds) +
      held.y -
      COPY_POINT.y +
      5 * calm * loopWave(seconds, DURATION, { cycles: 5 }),
  };
}

// The act's own clock: the first act starts before the loop does.
export function actSeconds(act: Act, seconds: number): number {
  return seconds - DURATION >= act.findAt ? seconds - DURATION : seconds;
}
