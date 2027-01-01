import type { SequenceStep, SplitSequenceStep } from "@huglead/shared/dtos";
import {
  isSplitStep,
  pathText,
  ROOT_LINE,
  sidePathOf,
  splitOf,
  walkSequence,
  type SequenceEntry,
  type SequencePath,
  type SequencePlace,
} from "@huglead/shared/sequence";

export const CARD_WIDTH = 248;
export const CARD_HEAD_HEIGHT = 28;
export const CARD_BODY_HEIGHT = 46;
export const PILL_HEIGHT = 26;
export const GAP_HEIGHT = 52;
export const END_WIDTH = 120;
export const END_HEIGHT = 30;

const END_GAP = 24;
const STEM = 24;
const PILL_ROOM = 66;
export const COUNT_ROOM = 64;
const SIDE_GAP = 28;
const LEVEL_GAP = 12;
const CORNER = 10;

interface Point {
  x: number;
  y: number;
}

interface Area {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

export interface PlacedStep extends Point {
  entry: SequenceEntry;
  height: number;
}

export interface PlacedPill extends Point {
  id: string;
  path: SequencePath;
  step: SplitSequenceStep;
  text: string;
  wireId: string;
}

export interface PlacedWire extends SequencePlace {
  bottom: number;
  fork: Point | null;
  id: string;
  isEnd: boolean;
  top: number;
  x: number;
}

interface Block {
  areas: Area[];
  pills: PlacedPill[];
  steps: PlacedStep[];
  wires: PlacedWire[];
}

export interface SequenceLayout extends Omit<Block, "areas"> {
  height: number;
  left: number;
  right: number;
}

export type MeasureText = (text: string) => number;

export function wireIdOf({ index, line }: SequencePlace): string {
  return `${line}/${String(index)}`;
}

function centered(width: number, top: number, height: number): Area {
  return { bottom: top + height, left: -width / 2, right: width / 2, top };
}

function shifted({ areas, pills, steps, wires }: Block, by: number): Block {
  return {
    areas: areas.map((area) => ({ ...area, left: area.left + by, right: area.right + by })),
    pills: pills.map((pill) => ({ ...pill, x: pill.x + by })),
    steps: steps.map((step) => ({ ...step, x: step.x + by })),
    wires: wires.map(({ fork, ...wire }) => ({
      ...wire,
      fork: fork === null ? null : { ...fork, x: fork.x + by },
      x: wire.x + by,
    })),
  };
}

function joined(blocks: readonly Block[]): Block {
  return {
    areas: blocks.flatMap(({ areas }) => areas),
    pills: blocks.flatMap(({ pills }) => pills),
    steps: blocks.flatMap(({ steps }) => steps),
    wires: blocks.flatMap(({ wires }) => wires),
  };
}

function distanceBetween(left: Block, right: Block): number {
  const needed = left.areas.flatMap((a) =>
    right.areas
      .filter((b) => a.top < b.bottom + LEVEL_GAP && b.top < a.bottom + LEVEL_GAP)
      .map((b) => a.right - b.left + SIDE_GAP),
  );

  return Math.ceil(Math.max(0, ...needed));
}

function forkedFrom(start: Point, { wires, ...block }: Block): Block {
  return {
    ...block,
    wires: wires.map((wire, index) => (index === 0 ? { ...wire, fork: start } : wire)),
  };
}

export function layoutSequence(
  steps: readonly SequenceStep[],
  measureText: MeasureText,
): SequenceLayout {
  const entries = walkSequence(steps);

  const lineFrom = (line: string, index: number, top: number): Block => {
    const entry = entries.find((other) => other.line === line && other.index === index);
    const bottom = top + (entry === undefined ? END_GAP : GAP_HEIGHT);
    const wire: PlacedWire = {
      bottom,
      fork: null,
      id: wireIdOf({ index, line }),
      index,
      isEnd: entry === undefined,
      line,
      top,
      x: 0,
    };

    return entry === undefined
      ? {
          areas: [centered(END_WIDTH, bottom, END_HEIGHT)],
          pills: [],
          steps: [],
          wires: [wire],
        }
      : stepFrom(entry, wire);
  };

  const stepFrom = (entry: SequenceEntry, wire: PlacedWire): Block => {
    const { index, line, step } = entry;
    const y = wire.bottom;
    const height = CARD_BODY_HEIGHT + (entry.hasWait ? CARD_HEAD_HEIGHT : 0);
    const bottom = y + height;
    const card = centered(CARD_WIDTH, y, height);
    const block: Block = {
      areas: [{ ...card, right: card.right + COUNT_ROOM }],
      pills: [],
      steps: [{ entry, height, x: 0, y }],
      wires: [wire],
    };

    if (!isSplitStep(step)) {
      return joined([block, lineFrom(line, index + 1, bottom)]);
    }

    const pillTop = bottom + STEM;
    const pathFrom = (path: SequencePath, place: SequencePlace): Block => {
      const text = pathText(step, path);
      const width = Math.ceil(measureText(text)) + PILL_ROOM;

      return joined([
        {
          areas: [centered(width, pillTop, PILL_HEIGHT)],
          pills: [
            {
              id: `${step.id}-${path}`,
              path,
              step,
              text,
              wireId: wireIdOf(place),
              x: 0,
              y: pillTop,
            },
          ],
          steps: [],
          wires: [],
        },
        lineFrom(place.line, place.index, pillTop + PILL_HEIGHT),
      ]);
    };
    const { main } = splitOf(step);
    const mainPart = pathFrom(main, { index: index + 1, line });
    const sidePart = pathFrom(sidePathOf(step), { index: 0, line: step.id });
    const distance =
      main === "yes" ? distanceBetween(mainPart, sidePart) : distanceBetween(sidePart, mainPart);
    const mainShift = main === "yes" ? -Math.round(distance / 2) : 0;
    const sideShift = main === "yes" ? distance + mainShift : -distance;
    const start = { x: 0, y: bottom };

    return joined([
      block,
      forkedFrom(start, shifted(mainPart, mainShift)),
      forkedFrom(start, shifted(sidePart, sideShift)),
    ]);
  };

  const { areas, ...placed } = lineFrom(ROOT_LINE, 0, CARD_BODY_HEIGHT);
  const everything = [...areas, centered(CARD_WIDTH, 0, CARD_BODY_HEIGHT)];

  return {
    ...placed,
    height: Math.max(...everything.map(({ bottom }) => bottom)),
    left: Math.min(...everything.map(({ left }) => left)),
    right: Math.max(...everything.map(({ right }) => right)),
  };
}

export function wirePath({ bottom, fork, top, x }: PlacedWire): string {
  if (fork === null || fork.x === x) {
    return `M${x} ${fork?.y ?? top}L${x} ${bottom}`;
  }

  const middle = fork.y + STEM / 2;
  const radius = Math.min(CORNER, Math.abs(x - fork.x) / 2);
  const turn = radius * Math.sign(x - fork.x);

  return [
    `M${fork.x} ${fork.y}L${fork.x} ${middle - radius}`,
    `Q${fork.x} ${middle} ${fork.x + turn} ${middle}`,
    `L${x - turn} ${middle}`,
    `Q${x} ${middle} ${x} ${middle + radius}`,
    `L${x} ${bottom}`,
  ].join("");
}
