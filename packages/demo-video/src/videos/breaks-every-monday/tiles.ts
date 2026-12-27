import { random } from "remotion";

export type TileFace = "column" | "corner" | "data" | "row";

export interface Tile {
  column: number;
  face: TileFace;
  index: number;
  row: number;
  width: number;
  x: number;
  y: number;
}

export const FLOOR = -400;
export const WALL_Z = -260;
export const ROWS = 9;
export const DATA_COLUMNS = 11;
export const TILE = { depth: 40, height: 96, wide: 182 } as const;
const NARROW = 104;
const WALL_WIDTH = NARROW + DATA_COLUMNS * TILE.wide;

function faceOf(column: number, row: number): TileFace {
  if (row === 0) {
    return column === 0 ? "corner" : "column";
  }

  return column === 0 ? "row" : "data";
}

export const tiles: readonly Tile[] = Array.from(
  { length: (DATA_COLUMNS + 1) * ROWS },
  (_, index) => {
    const column = index % (DATA_COLUMNS + 1);
    const row = Math.floor(index / (DATA_COLUMNS + 1));
    const width = column === 0 ? NARROW : TILE.wide;
    const left = column === 0 ? 0 : NARROW + (column - 1) * TILE.wide;

    return {
      column,
      face: faceOf(column, row),
      index,
      row,
      width,
      x: left + width / 2 - WALL_WIDTH / 2,
      y: FLOOR + (ROWS - 1 - row + 0.5) * TILE.height,
    };
  },
);

export function noise(tile: Tile, name: string): number {
  return 2 * random(`${name}-${tile.index}`) - 1;
}

export const COLLAPSE_LEAD_IN = 0.5;
const FIRST_COLUMN = 10;

export function releaseTime(tile: Tile): number {
  const distance = Math.abs(tile.column - FIRST_COLUMN);

  return distance === 0
    ? 0.12
    : 0.6 + (distance - 1) * 0.135 + 0.05 * noise(tile, "column") + (ROWS - 1 - tile.row) * 0.012;
}

export function fallDirection({ column }: Tile): number {
  return Math.sign(column - FIRST_COLUMN);
}

const SHELF = { depth: 46, z: -200 };

// The tidy two-row table that the fallen tiles build under the first reply.
export function shelfPlace(tile: Tile): readonly [x: number, y: number, z: number] {
  const level = tile.row % 2;
  const layer = Math.floor(tile.row / 2);
  const isLast = tile.row === ROWS - 1;

  return [
    tile.x,
    FLOOR + (isLast || level === 1 ? 0.5 : 1.5) * TILE.height,
    SHELF.z - layer * SHELF.depth,
  ];
}
