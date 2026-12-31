import type { SequenceLayout } from "./sequence-layout";

const FREE_WIDTH = 0.6;
const FREE_TOP = 0.5;
const FREE_BOTTOM = 0.6;
const FIRST_TOP = 28;

export interface CanvasSize {
  height: number;
  width: number;
}

export interface CanvasPlane extends CanvasSize {
  axis: number;
  top: number;
}

export interface CanvasView {
  left: number;
  top: number;
}

export function canvasPlane(
  { height, width }: CanvasSize,
  layout: Pick<SequenceLayout, "height" | "left" | "right">,
): CanvasPlane {
  const side = Math.round(width * FREE_WIDTH);
  const top = Math.round(height * FREE_TOP);
  const bottom = Math.round(Math.max(height * FREE_BOTTOM, height - layout.height));

  return {
    axis: side - layout.left,
    height: top + layout.height + bottom,
    top,
    width: 2 * side - layout.left + layout.right,
  };
}

export function firstView({ width }: CanvasSize): CanvasView {
  return { left: -width / 2, top: -FIRST_TOP };
}
