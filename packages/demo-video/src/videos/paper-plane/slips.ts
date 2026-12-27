import { random } from "remotion";
import type { Vector3 } from "three";
import { ease, lerp, progress } from "../../kit/math/motion";
import { bend, creaseAt } from "./paper";
import { CENTER, sweepAngle, sweptAt } from "./sweep";
import { arrivals } from "./timeline";

export const POST = { height: 600, width: 1130, x: -60, y: 118, z: 17 };

export const CELL = { height: 300, width: 440 };
export const COLUMNS = 6;
export const ROWS = 6;

export type SlipKind = "bars" | "doodle" | "photo" | "scribble";

export interface Slip {
  arrivesAt: number;
  height: number;
  index: number;
  kind: SlipKind;
  isCovered: boolean;
  leavesAt: number;
  level: number;
  reach: number;
  turn: number;
  width: number;
  x: number;
  y: number;
}

const KINDS: readonly SlipKind[] = ["bars", "photo", "bars", "doodle", "scribble", "bars"];

const SPOTS: readonly (readonly [x: number, y: number, turn: number])[] = [
  [-1080, 520, 8],
  [-770, 560, -7],
  [-420, 590, 4],
  [-90, 560, -5],
  [250, 585, 9],
  [590, 545, -6],
  [900, 580, 5],
  [1180, 500, -10],
  [-930, 335, -12],
  [-1210, 260, 6],
  [-880, 90, 7],
  [-1180, -20, -8],
  [-850, -150, -5],
  [-1130, -290, 9],
  [760, 330, 10],
  [1060, 300, -4],
  [800, 110, -8],
  [1130, 70, 11],
  [770, -110, 6],
  [1080, -160, -9],
  [-640, -330, 11],
  [-830, -480, -9],
  [-340, -300, -6],
  [-450, -500, 5],
  [-30, -330, 8],
  [-120, -540, -8],
  [270, -300, -10],
  [220, -520, 6],
  [560, -320, 5],
  [560, -540, -7],
  [850, -350, -11],
  [900, -560, 8],
  [1190, -420, 7],
  [-1130, -560, 4],
  [430, 470, -12],
  [-600, 455, 9],
];

type Box = Pick<Slip, "height" | "width" | "x" | "y">;

function overlaps(a: Box, b: Box): boolean {
  const reach = (first: number, second: number) => (first + second) / 2 + 8;
  return (
    Math.abs(a.x - b.x) < reach(a.width, b.width) && Math.abs(a.y - b.y) < reach(a.height, b.height)
  );
}

const PEN_HALF = 52;
const CLEARANCE = 14;
const UNSTACK_GAP = 0.03;

function besidePost({ height, turn, width, x, y }: Box & Pick<Slip, "turn">) {
  const cos = Math.cos(turn);
  const sin = Math.abs(Math.sin(turn));
  const gapX = Math.abs(x - POST.x) - (width * cos + height * sin + POST.width) / 2;
  const gapY = Math.abs(y - POST.y) - (height * cos + width * sin + POST.height) / 2;

  if (Math.max(gapX, gapY) >= CLEARANCE) {
    return { x, y };
  }

  return gapX > gapY
    ? { x: x + Math.sign(x - POST.x) * (CLEARANCE - gapX), y }
    : { x, y: y + Math.sign(y - POST.y) * (CLEARANCE - gapY) };
}

function layOut(): readonly Slip[] {
  const spread = SPOTS.map(([spotX, spotY, degrees], index): Slip => {
    const chance = (what: string) => random(`slip-${what}-${index}`);
    const height = lerp(205, 270, chance("height"));
    const width = lerp(320, 410, chance("width"));
    const turn = (degrees * Math.PI) / 180;
    const { x, y } = besidePost({ height, turn, width, x: spotX, y: spotY });
    const angle = Math.atan2(y - CENTER.y, x - CENTER.x);
    const across = Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height;
    const reach = across / 2 + PEN_HALF;
    const lead = reach / Math.hypot(x - CENTER.x, y - CENTER.y);

    return {
      arrivesAt: arrivals.at + arrivals.spread * (1 - (x + 1250) / 2500),
      height,
      index,
      isCovered: false,
      kind: KINDS[index % KINDS.length] ?? "bars",
      leavesAt: sweptAt(angle - lead),
      level: 0,
      reach,
      turn,
      width,
      x,
      y,
    };
  });
  const placed: Slip[] = [];

  for (const slip of spread.toSorted((a, b) => b.leavesAt - a.leavesAt)) {
    const below = placed.filter((other) => overlaps(slip, other));
    const level = Math.max(0, ...below.map((other) => other.level + 1));

    for (const other of below) {
      other.isCovered = true;
    }

    const leavesAt = Math.min(slip.leavesAt, ...below.map((other) => other.leavesAt - UNSTACK_GAP));
    placed.push({ ...slip, leavesAt, level });
  }

  return placed.toSorted((a, b) => a.index - b.index);
}

export const slips = layOut();

export interface SlipMotion {
  isGone: boolean;
  place: (point: Vector3) => void;
  rest: number;
}

const LAYER = 1.1;

function restOf(slip: Slip): (point: Vector3) => void {
  const chance = (what: string) => random(`slip-${what}-${slip.index}`);
  const cos = Math.cos(slip.turn);
  const sin = Math.sin(slip.turn);
  const curl = slip.isCovered ? 0 : 8 + 16 * chance("curl");
  const corner = chance("corner") > 0.5 ? 1 : -1;

  return (point) => {
    const { x, y } = point;
    const edge = Math.max(0, (x / slip.width) * corner * 1.4 + (y / slip.height) * 1.1 - 0.35);
    point.set(x * cos - y * sin, x * sin + y * cos, curl * edge * edge);
  };
}

function swept(slip: Slip, seconds: number): SlipMotion {
  const rest = 2 + slip.level * LAYER;
  const rested = restOf(slip);
  const age = seconds - slip.leavesAt;
  const from = Math.hypot(slip.x - CENTER.x, slip.y - CENTER.y);
  const start = Math.atan2(slip.y - CENTER.y, slip.x - CENTER.x);
  const out = from + 500 * age + 4600 * age * age;
  const follow = sweepAngle(seconds) - sweepAngle(slip.leavesAt);
  const pushed = follow - slip.reach / from + slip.reach / out;
  const angle = start + pushed;
  const lift = 60 * progress(age, { duration: 0.12 }) + 1900 * age;
  const curl = 0.4 * progress(age, { duration: 0.16 });
  const crease = creaseAt({ x: 0, y: 0 }, start, -1);
  const cos = Math.cos(pushed);
  const sin = Math.sin(pushed);

  return {
    isGone: out > 2300,
    place: (point) => {
      rested(point);
      bend(point, crease, { angle: curl, radius: 170 });
      const { x, y } = point;
      point.x = CENTER.x + Math.cos(angle) * out + x * cos - y * sin;
      point.y = CENTER.y + Math.sin(angle) * out + x * sin + y * cos;
      point.z += rest + lift;
    },
    rest,
  };
}

export function slipMotion(slip: Slip, seconds: number): SlipMotion {
  const rest = 2 + slip.level * LAYER;

  if (seconds >= slip.leavesAt && seconds < arrivals.at - 0.5) {
    return swept(slip, seconds);
  }

  const age = seconds < slip.leavesAt ? arrivals.duration : seconds - slip.arrivesAt;

  return {
    isGone: age < 0,
    place: landing({
      age,
      band: slip.level * 50,
      duration: arrivals.duration,
      key: `slip-p-${slip.index}`,
      rested: restOf(slip),
      size: slip.width / 2,
      x: slip.x,
      y: slip.y,
      z: rest,
    }),
    rest,
  };
}

interface LandingOptions {
  age: number;
  band: number;
  duration: number;
  key: string;
  rested: (point: Vector3) => void;
  size: number;
  x: number;
  y: number;
  z: number;
}

export function landing(options: LandingOptions): (point: Vector3) => void {
  const { age, band, duration, key, rested, size, x, y, z } = options;
  const chance = (what: string) => random(`${key}-land-${what}`);
  const left = 1 - progress(age, { duration, easing: ease.linear });
  const phase = 2 * Math.PI * chance("phase");
  const swing = left ** 1.6;
  const pitch = swing * 0.42 * Math.sin((1 - left) * 9 + phase);
  const roll = swing * 0.36 * Math.cos((1 - left) * 7.5 + phase);
  const yaw = left ** 2 * (chance("yaw") - 0.5) * 1.1;
  const back = 2700 * left ** 2.6;
  const side = (y - POST.y) * 0.75 * left ** 1.8;
  const height = 380 * left ** 1.9 + band * left ** 1.1;
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);

  return (point) => {
    rested(point);
    const arch = 1 - (point.x / size) ** 2;
    point.z += swing * 50 * arch * Math.sin((1 - left) * 11 + phase * 2);
    const turnedX = point.x * cosYaw - point.y * sinYaw;
    const turnedY = point.x * sinYaw + point.y * cosYaw;
    const pitchedX = turnedX * Math.cos(pitch) + point.z * Math.sin(pitch);
    const pitchedZ = point.z * Math.cos(pitch) - turnedX * Math.sin(pitch);
    point.x = pitchedX + x - back;
    point.y = turnedY * Math.cos(roll) - pitchedZ * Math.sin(roll) + y + side;
    point.z = pitchedZ * Math.cos(roll) + turnedY * Math.sin(roll) + z + height;
  };
}
