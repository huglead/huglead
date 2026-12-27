import type { Vector3 } from "three";
import { ease, lerp, progress } from "../../kit/math/motion";
import { bend, creaseAt, cutSheet, type Crease, type Point } from "./paper";
import { folds } from "./timeline";

export const SHEET = { height: 848, width: 1200 };

const NOSE: Point = { x: SHEET.width / 2, y: 0 };
const DEGREE = Math.PI / 180;
const FIRST = 45 * DEGREE;
const SECOND = 22.5 * DEGREE;
const WING = 4.6 * DEGREE;

function fromNose(angle: number, side: -1 | 1): Crease {
  return creaseAt(NOSE, Math.PI - angle * side, side === 1 ? -1 : 1);
}

const PREIMAGES = [
  WING,
  SECOND,
  FIRST - WING,
  FIRST,
  FIRST + WING,
  2 * FIRST - SECOND,
  2 * FIRST - WING,
];

export function cutPlaneSheet() {
  return cutSheet({
    ...SHEET,
    cell: 42,
    creases: [
      creaseAt(NOSE, Math.PI),
      ...PREIMAGES.flatMap((angle) => [fromNose(angle, 1), fromNose(angle, -1)]),
    ],
    rulings: [SECOND, FIRST, 2 * FIRST - SECOND].flatMap((angle) => [
      fromNose(angle, 1),
      fromNose(angle, -1),
    ]),
  });
}

export interface FoldState {
  corners: readonly [top: number, bottom: number];
  edges: readonly [top: number, bottom: number];
  half: number;
  wings: number;
}

export function foldStateAt(seconds: number): FoldState {
  const amount = (fold: keyof typeof folds) =>
    progress(seconds, { ...folds[fold], easing: ease.linear });

  return {
    corners: [amount("topCorner"), amount("bottomCorner")],
    edges: [amount("topEdge"), amount("bottomEdge")],
    half: amount("half"),
    wings: amount("wings"),
  };
}

const HALF_ANGLE = 83 * DEGREE;
const DIHEDRAL = 6 * DEGREE;

interface FlapLook {
  open: number;
  soft: number;
  tight: number;
}

function flap(amount: number, { open, soft, tight }: FlapLook) {
  const turn = progress(amount, { duration: 0.86, easing: ease.travel });
  const press = progress(amount, { at: 0.3, duration: 0.7, easing: ease.travel });
  return { angle: turn * (Math.PI - open), radius: lerp(soft, tight, press) };
}

const sides = [
  { corner: fromNose(FIRST, 1), edge: fromNose(SECOND, 1), sign: 1, wing: fromNose(WING, 1) },
  { corner: fromNose(FIRST, -1), edge: fromNose(SECOND, -1), sign: -1, wing: fromNose(WING, -1) },
] as const;

const spines = [creaseAt(NOSE, 0, 1), creaseAt(NOSE, 0, -1)] as const;

export function foldPoint(point: Vector3, state: FoldState): void {
  const index = point.y >= 0 ? 0 : 1;
  const { corner, edge, wing } = sides[index];

  const open = 0.03 * (1 - Math.min(1, state.edges[index] * 4));

  if (state.corners[index] > 0) {
    bend(point, corner, flap(state.corners[index], { open, soft: 95, tight: 1 }));
  }

  if (state.edges[index] > 0) {
    bend(point, edge, flap(state.edges[index], { open: 0.05, soft: 70, tight: 2.6 }));
  }

  const half = ease.travel(state.half) * HALF_ANGLE;
  const wings = ease.travel(state.wings) * (HALF_ANGLE - DIHEDRAL);

  if (wings > 0) {
    bend(point, wing, { angle: -wings, radius: lerp(40, 2.5, state.wings) });
  }

  if (half > 0) {
    bend(point, spines[index], { angle: half, radius: lerp(60, 7, ease.travel(state.half)) });
  }
}

export const grips = {
  bottomCorner: { x: SHEET.width / 2 - 14, y: -SHEET.height / 2 + 14 },
  bottomEdge: { x: SHEET.width / 2 - 270, y: -262 },
  half: { x: -300, y: -366 },
  tail: { x: -540, y: -190 },
  topCorner: { x: SHEET.width / 2 - 14, y: SHEET.height / 2 - 14 },
  topEdge: { x: SHEET.width / 2 - 270, y: 262 },
  wings: { x: -300, y: -366 },
} as const satisfies Record<keyof typeof folds | "tail", Point>;
