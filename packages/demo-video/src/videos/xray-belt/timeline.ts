import { Easing } from "remotion";
import type { CameraShots } from "../../kit/math/camera";
import type { CursorStops } from "../../kit/math/cursor";
import { ease, lerp, progress, springAt } from "../../kit/math/motion";
import type { MotionBlur } from "../../video";

export const ID = "xray-belt";
export const DURATION = 13.9;
export const BLUR: MotionBlur = {
  ranges: [
    [5.65, 6],
    [7.45, 7.95],
    [11.65, 12.75],
  ],
  samples: 6,
};

export const FIELD = { left: 900, right: 1832 } as const;
export const RAIL = { left: 32, right: 88 } as const;
export const BEAM = 120;
export const BOX = { height: 548, width: 880, y: 412 } as const;
export const BACK = { height: 520, y: 1040 } as const;
export const LANE_EDGE = 736;
export const LABEL_WIDTH = 480;
export const SEAM = 502;
export const RIB = 40;

export const beats = {
  jokeScan: 0.1,
  jokeDrain: 0.95,
  jokeGo: 1.25,
  askStop: 4,
  askScan: 4.05,
  mark: 4.2,
  enterField: 5.3,
  verdict: 6,
  leaveField: 7.1,
  message: 8.35,
  copy: 10.75,
  grab: 11.45,
  run: 11.65,
} as const;

const SLIDE = { in: 1, out: 1.3 } as const;
const STOP = { ask: 350, joke: 352, outside: 2080, scan: 916 } as const;
const CREEP = { ease: 0.8, speed: 34 } as const;

interface BeltBox {
  gap: number;
  key: BoxKey;
  width: number;
}

export type BoxKey = "ask" | "trophy" | "bone" | "chilli";

const BOXES: readonly BeltBox[] = [
  { gap: 0, key: "bone", width: 860 },
  { gap: 260, key: "trophy", width: 820 },
  { gap: 260, key: "ask", width: BOX.width },
  { gap: 1500, key: "chilli", width: 660 },
];
const LAST_GAP = 260;
const ASK_BEHIND = 260 + 820 + 260 + BOX.width;

const loose = BOXES.reduce((sum, { gap, width }) => sum + gap + width, LAST_GAP);
const LAP = Math.ceil(loose / RIB) * RIB;

export const slideCurve = Easing.bezier(0.55, 0, 0.12, 1);
const passCurve = Easing.bezier(0.42, 0, 0.35, 1);

function creepAt(seconds: number): number {
  const { ease: ramp, speed } = CREEP;
  const slowing = Math.min(Math.max(seconds - beats.leaveField, 0), ramp);
  const starting = Math.min(Math.max(seconds - beats.run, 0), ramp);
  return (
    speed *
    (Math.min(seconds, beats.leaveField) +
      slowing -
      slowing ** 2 / (2 * ramp) +
      starting ** 2 / (2 * ramp) +
      Math.max(seconds - beats.run - ramp, 0))
  );
}

const askAhead = STOP.joke - ASK_BEHIND;
const firstRun = STOP.ask - askAhead - creepAt(beats.askStop);
const slideIn = STOP.scan - STOP.ask - (creepAt(beats.verdict) - creepAt(beats.askStop));
const slideOut = STOP.outside - STOP.scan - (creepAt(beats.run) - creepAt(beats.verdict));
const lastRun = LAP - firstRun - slideIn - slideOut - creepAt(DURATION);

export function beltAt(seconds: number): number {
  const over = (at: number, duration: number, easing: (value: number) => number): number =>
    progress(seconds, { at, duration, easing });

  return (
    creepAt(seconds) +
    firstRun * over(beats.jokeGo, beats.askStop - beats.jokeGo, passCurve) +
    slideIn * over(beats.enterField, SLIDE.in, slideCurve) +
    slideOut * over(beats.leaveField, SLIDE.out, slideCurve) +
    lastRun * over(beats.run, DURATION - beats.run, passCurve)
  );
}

export interface PlacedBox {
  id: string;
  key: BoxKey;
  lap: number;
  left: number;
  width: number;
}

export function boxesAt(seconds: number): PlacedBox[] {
  const belt = beltAt(seconds);
  let behind: number = STOP.joke;

  return BOXES.flatMap(({ gap, key, width }, index) => {
    behind -= index === 0 ? 0 : gap + width;
    const left = behind + belt;
    return [-1, 0, 1].map((lap) => ({
      id: `${key}-${lap}`,
      key,
      lap,
      left: left + lap * LAP,
      width,
    }));
  }).filter(({ left, width }) => left < 4400 && left + width > -300);
}

const BACK_ROW = [
  { key: "clip", width: 560 },
  { key: "coil", width: 700 },
  { key: "bulb", width: 480 },
  { key: "glasses", width: 640 },
] as const;

export interface BackBox {
  id: string;
  left: number;
  prop: (typeof BACK_ROW)[number]["key"];
  width: number;
}

const BACK_LAP = 2760;
const BACK_GAP = (BACK_LAP - BACK_ROW.reduce((sum, { width }) => sum + width, 0)) / BACK_ROW.length;

export function backBeltAt(seconds: number): number {
  return (BACK_LAP * seconds) / DURATION;
}

export function backRowAt(seconds: number): BackBox[] {
  const belt = backBeltAt(seconds) % BACK_LAP;
  let next = -BACK_LAP;

  return [0, 1, 2]
    .flatMap((lap) =>
      BACK_ROW.map(({ key, width }) => {
        const left = next + belt;
        next += width + BACK_GAP;
        return { id: `${key}-${lap}`, left, prop: key, width };
      }),
    )
    .filter(({ left, width }) => left + width > -100 && left < 4400);
}

export function drainAt({ key, lap, left, width }: PlacedBox, seconds: number): number {
  const passed = progress(left + width / 2, { at: 1400, duration: 200, easing: ease.linear });
  const judged =
    key === "bone" && lap === 0
      ? progress(seconds, { at: beats.jokeDrain, duration: 0.3, easing: ease.linear })
      : 0;
  return Math.max(passed, judged);
}

const calm = Easing.inOut(Easing.sin);

export const SHOTS: CameraShots = [
  { at: 0, x: 960, y: 540, zoom: 1 },
  { at: 3.2, easing: calm, move: 2.1, x: 962, y: 526, zoom: 1.03 },
  { at: beats.enterField + 0.05, move: 0.95, x: 1376, y: 428, zoom: 1.25 },
  { at: 6.2, easing: calm, move: 0.95, x: 1378, y: 424, zoom: 1.29 },
  { at: beats.leaveField, easing: slideCurve, move: SLIDE.out, x: 2850, y: 534, zoom: 1.08 },
  { at: 8.4, easing: calm, move: 3, x: 2862, y: 528, zoom: 1.1 },
  {
    at: beats.run - 0.05,
    easing: Easing.bezier(0.6, 0, 0.25, 1),
    move: 1.2,
    x: 960,
    y: 540,
    zoom: 1,
  },
];

export interface PropPose {
  pitch: number;
  roll: number;
  scale: number;
  shift: number;
  yaw: number;
}

export function basketAt(seconds: number): PropPose {
  const next = springAt(seconds, beats.enterField + 0.1, "physical");
  const turn = progress(seconds, { at: beats.verdict - 0.15, duration: 1.2, easing: ease.travel });
  const linger = progress(seconds, { at: beats.verdict, duration: 6.5, easing: ease.linear });

  return {
    pitch: lerp(0.3, 0.42, turn),
    roll:
      -0.07 * (1 - next) +
      0.045 *
        Math.sin((seconds - beats.askStop) * 7) *
        Math.exp(-Math.abs(seconds - beats.askStop) * 1.6),
    scale: lerp(0.84, 1.02, Math.min(next, 1)),
    shift: 206 * (1 - next),
    yaw: 0.36 - 0.6 * turn - 0.5 * linger,
  };
}

export function boneAt(seconds: number, lap: number): PropPose {
  const next = lap === 0 ? springAt(seconds, beats.jokeGo + 0.1, "physical") : 0;

  return {
    pitch: 0.12,
    roll: lerp(0.95, 0.3, next),
    scale: lerp(0.92, 1.05, Math.min(next, 1)),
    shift: 212 * (1 - next),
    yaw: 0.1,
  };
}

export const CARD = { height: 188, padding: 14, scale: 3.42, width: 228 } as const;
export const CARD_AT = { left: 2806, top: 74 } as const;
const COPY_POINT = {
  x: CARD_AT.left + 72 * CARD.scale,
  y: CARD_AT.top + 160 * CARD.scale,
};
const HOLD_POINT = { x: CARD_AT.left + 560, y: CARD_AT.top + 420 };

export const STOPS: CursorStops = [
  { at: 0, x: 3420, y: 1260 },
  { at: 10, bow: 0.1, travel: 0.6, x: 3500, y: 860 },
  { at: beats.copy - 0.15, press: true, travel: 0.62, x: COPY_POINT.x, y: COPY_POINT.y },
  { at: beats.grab, bow: 0.1, travel: 0.4, x: HOLD_POINT.x, y: HOLD_POINT.y },
  { at: beats.grab + 0.58, bow: -0.12, travel: 0.54, x: HOLD_POINT.x + 420, y: -820 },
];
