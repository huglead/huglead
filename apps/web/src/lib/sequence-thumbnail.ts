import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import { isSplitStep } from "@huglead/shared/sequence";

export const TILE_SIZE = 22;

const STEP_X = 32;
const STEP_Y = 29;
const CENTER = TILE_SIZE / 2;
const CORNER = 8;

interface ThumbnailTile {
  id: string;
  type: SequenceStepType;
  x: number;
  y: number;
}

interface SequenceThumbnail {
  height: number;
  path: string;
  tiles: ThumbnailTile[];
  width: number;
}

type Drawing = Pick<SequenceThumbnail, "path" | "tiles">;

function drawLine(steps: readonly SequenceStep[], left: number, top: number): Drawing {
  const drawings = steps.map((step, index): Drawing => {
    const x = left + index * STEP_X;
    const middle = { x: x + CENTER, y: top + CENTER };
    const next = index < steps.length - 1 ? `M${middle.x} ${middle.y}h${STEP_X}` : "";
    const hasSide = isSplitStep(step) && step.side.length > 0;
    const side = hasSide ? drawLine(step.side, x + STEP_X, top + STEP_Y) : null;
    const down = hasSide
      ? `M${middle.x} ${middle.y}v${STEP_Y - CORNER}q0 ${CORNER} ${CORNER} ${CORNER}h${STEP_X - CORNER}`
      : "";

    return {
      path: `${next}${down}${side?.path ?? ""}`,
      tiles: [{ id: step.id, type: step.type, x, y: top }, ...(side?.tiles ?? [])],
    };
  });

  return {
    path: drawings.map(({ path }) => path).join(""),
    tiles: drawings.flatMap(({ tiles }) => tiles),
  };
}

export function sequenceThumbnail(steps: readonly SequenceStep[]): SequenceThumbnail {
  const { path, tiles } = drawLine(steps, 0, 0);

  return {
    height: Math.max(0, ...tiles.map(({ y }) => y + TILE_SIZE)),
    path,
    tiles,
    width: Math.max(0, ...tiles.map(({ x }) => x + TILE_SIZE)),
  };
}
