import { random } from "remotion";
import { Euler, Quaternion, Vector3 } from "three";
import { smoothPath, streetPath, type Path } from "./path";
import { DATA_COLUMNS, ROWS, TILE, type Tile } from "./tiles";

const STREET = { x: 46, y: 36 };
export const CORD_POINTS = 1800;

const boardTurn = new Quaternion().setFromEuler(new Euler(-0.62, 0, 0));
const boardPlace = new Vector3(0, 10, -430);

export const board = { place: boardPlace, turn: boardTurn };

const height = ROWS * TILE.height + (ROWS - 1) * STREET.y;

export const BOARD_SIZE = {
  depth: 34,
  height: height + 90,
  width: DATA_COLUMNS * (TILE.wide + STREET.x) + 104 + 90,
};

export function cityPlace(tile: Tile): Vector3 {
  return new Vector3(
    tile.x + (tile.column - DATA_COLUMNS / 2) * STREET.x,
    height / 2 - TILE.height / 2 - tile.row * (TILE.height + STREET.y),
    TILE.depth / 2,
  );
}

type Ground = "land" | "park" | "water";

const PARKS = new Set(["2-3", "3-3", "9-6", "10-6", "10-7", "9-8", "10-8"]);
const RIVER = new Set([
  "1-0",
  "1-1",
  "2-1",
  "2-2",
  "3-4",
  "3-5",
  "4-5",
  "4-6",
  "4-7",
  "5-7",
  "5-8",
  "6-8",
]);

export function groundOf({ column, row }: Tile): Ground {
  const name = `${column}-${row}`;

  if (RIVER.has(name)) {
    return "water";
  }

  return PARKS.has(name) ? "park" : "land";
}

const facedown = new Quaternion().setFromEuler(new Euler(Math.PI, 0, 0));
export const cityTurn = boardTurn.clone().multiply(facedown);

export const boardUp = new Vector3(0, 0, 1).applyQuaternion(boardTurn);

export function onBoard(point: Vector3): Vector3 {
  return point.clone().applyQuaternion(boardTurn).add(boardPlace);
}

function crossing(column: number, row: number, lift = 0): Vector3 {
  const left = -BOARD_SIZE.width / 2 + 45 + 104 + STREET.x / 2;
  const top = height / 2 - TILE.height - STREET.y / 2;
  return new Vector3(
    left + column * (TILE.wide + STREET.x),
    top - row * (TILE.height + STREET.y),
    lift,
  );
}

const STOPS = [
  [1, 7],
  [0, 5],
  [0, 3],
  [1, 1],
  [10, 0],
  [10, 2],
  [9, 4],
  [10, 6],
  [9, 7],
  [7, 7],
  [5, 7],
  [3, 7],
] as const;

export const pins: readonly Vector3[] = STOPS.map(([column, row]) =>
  onBoard(crossing(column, row, 6)),
);

const ROUTE = [
  [1, 7],
  [1, 5],
  [0, 5],
  [0, 2],
  [1, 2],
  [1, 0],
  [10, 0],
  [10, 3],
  [9, 3],
  [9, 5],
  [10, 5],
  [10, 7],
] as const;

export const route: Path = streetPath(
  ROUTE.map(([column, row]) => crossing(column, row, 20)),
  44,
  CORD_POINTS,
).map(onBoard);

const TANGLE_ORDER = [0, 9, 2, 11, 7, 1, 10, 5, 0, 8, 3, 11, 6, 9, 1, 7, 10, 4];

export const tangle: Path = smoothPath(
  TANGLE_ORDER.flatMap((stop, index): [number, number, number][] => {
    const pin = STOPS[stop] ?? STOPS[0];
    const near = crossing(pin[0], pin[1]);
    const spin = random(`spin-${index}`) * Math.PI * 2;
    const reach = 58 + 46 * random(`reach-${index}`);

    return [0, 1.5, 3, 4.5].map((step, turn) => {
      const point = onBoard(
        new Vector3(
          near.x + Math.cos(spin + step) * reach * 1.25,
          near.y + Math.sin(spin + step) * reach * 0.8,
          122 + 50 * random(`lift-${index}-${turn}`),
        ),
      );
      return [point.x, point.y, point.z];
    });
  }),
  CORD_POINTS,
);

export const flight: Path = smoothPath(
  [
    [770, -330, -300],
    [830, -60, -290],
    [900, 330, -120],
    [720, 480, -150],
    [560, 330, -190],
    [690, 180, -190],
    [820, 330, -160],
    [560, 540, -150],
    [200, 505, -190],
    [-120, 540, -190],
    [-330, 760, -190],
  ],
  CORD_POINTS,
);
