import { CheckIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { DATA_COLUMNS, ROWS, TILE, type Tile } from "./tiles";

const CELL = { height: TILE.height * 2, width: TILE.wide * 2 };
const GRID = 6;
const LETTERS = "ABCDEFGHIJK";
const FILLS = ["long", "pair", "short", "green", "blue", "amber", "empty"] as const;

type Fill = (typeof FILLS)[number];
type CellName = Fill | "broken" | "corner" | "done" | `column-${number}` | `row-${number}`;

const names: readonly CellName[] = [
  "corner",
  ...Array.from({ length: DATA_COLUMNS }, (_, index): CellName => `column-${index + 1}`),
  ...Array.from({ length: ROWS - 1 }, (_, index): CellName => `row-${index + 1}`),
  ...FILLS,
  "broken",
  "done",
];

export const ATLAS = { height: CELL.height * GRID, width: CELL.width * GRID };

const pills: Partial<Record<Fill, string>> = {
  amber: cn("w-44 bg-[#ffc24b]"),
  blue: cn("w-52 bg-[#8db4ff]"),
  green: cn("w-44 bg-[#7fd6ad]"),
};

const bars: Partial<Record<Fill, readonly string[]>> = {
  long: [cn("w-62")],
  pair: [cn("w-62"), cn("w-36")],
  short: [cn("w-38")],
};

function CellFill({ fill }: Readonly<{ fill: Fill }>) {
  if (pills[fill] !== undefined) {
    return <span className={cn("h-22 rounded-2xl", pills[fill])} />;
  }

  return (
    <span className="flex flex-col gap-6">
      {bars[fill]?.map((width) => (
        <span className={cn("h-9 rounded-full bg-[#a9b5c9]", width)} key={width} />
      ))}
    </span>
  );
}

function DoneMark() {
  return (
    <>
      <span className="flex size-24 items-center justify-center rounded-full bg-[#1f9d76]">
        <CheckIcon className="size-16 stroke-3 text-white" />
      </span>
      <span className="h-9 w-40 rounded-full bg-[#a9b5c9]" />
    </>
  );
}

function cellLook(name: CellName): { className: string; content: ReactNode } {
  if (name === "corner") {
    return { className: cn("bg-[#1f9d76]"), content: null };
  }

  if (name === "broken") {
    return {
      className: cn(
        "justify-center bg-[#ffe1e0] text-[108px] font-bold tracking-tight text-[#e0352b]",
      ),
      content: "#REF!",
    };
  }

  if (name === "done") {
    return { className: cn("gap-7 bg-[#f4f6fa] pl-10"), content: <DoneMark /> };
  }

  if (name.startsWith("column-")) {
    return {
      className: cn("justify-center bg-[#1f9d76] text-[124px] font-semibold text-white"),
      content: LETTERS.charAt(Number(name.slice("column-".length)) - 1),
    };
  }

  if (name.startsWith("row-")) {
    return {
      className: cn("justify-center bg-[#d5efe4] text-[104px] font-semibold text-[#17785a]"),
      content: name.slice("row-".length),
    };
  }

  const fill = FILLS.find((entry) => entry === name) ?? "empty";
  return { className: cn("bg-[#f4f6fa] pl-12"), content: <CellFill fill={fill} /> };
}

export function TileAtlas() {
  return (
    <div className="flex flex-wrap content-start font-sans" style={ATLAS}>
      {names.map((name) => {
        const { className, content } = cellLook(name);

        return (
          <div className={cn("flex items-center", className)} key={name} style={CELL}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

export type TilePrint = "broken" | "done" | "plain";

function slotOf(name: CellName, share: number): readonly [number, number, number, number] {
  const index = names.indexOf(name);
  const column = index % GRID;
  const row = Math.floor(index / GRID);
  return [(column + (1 - share) / 2) / GRID, 1 - (row + 1) / GRID, share / GRID, 1 / GRID];
}

const FILL_ORDER: readonly Fill[] = ["long", "pair", "green", "long", "short", "amber", "blue"];

export function faceSlot(tile: Tile, print: TilePrint): readonly [number, number, number, number] {
  const { column, face, row, width } = tile;

  switch (face) {
    case "corner":
      return slotOf("corner", 0.5);
    case "column":
      return slotOf(`column-${column}`, 1);
    case "row":
      return slotOf(`row-${row}`, width / TILE.wide);
    case "data": {
      if (print !== "plain") {
        return slotOf(print, 1);
      }

      const isSkipped = (column * 5 + row * 3) % 11 === 0;
      return slotOf(
        isSkipped ? "empty" : (FILL_ORDER[(column * 3 + row * (column % 3)) % 7] ?? "long"),
        1,
      );
    }
  }
}
