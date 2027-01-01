import { CARD_WIDTH, type PlacedStep, type SequenceLayout } from "./sequence-layout";

const FREE_WIDTH = 0.6;
const FREE_TOP = 0.5;
const FREE_BOTTOM = 0.6;
const FIRST_TOP = 28;
const SIDE_MARGIN = 28;
const TOP_MARGIN = 36;
const PANEL_SHARE = 0.5;
const PANEL_ROOM = 400;
const SHEET_SHARE = 0.62;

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

export function roomBesidePanel({ height, width }: CanvasSize, isSheet: boolean): CanvasSize {
  return isSheet
    ? { height: height - Math.round(height * SHEET_SHARE), width }
    : { height, width: width - Math.min(PANEL_ROOM, width * PANEL_SHARE) };
}

/** A card, and what stands at its right side. */
export interface FocusedCard extends Pick<PlacedStep, "height" | "x" | "y"> {
  sideRoom?: number;
}

interface Extent {
  length: number;
  margin: number;
  start: number;
}

function scrolledTo({ length, margin, start }: Extent, at: number, room: number): number {
  if (length > room - 2 * margin) {
    return start + length / 2 - room / 2;
  }

  return Math.min(start - margin, Math.max(at, start + length + margin - room));
}

export function viewWith(
  { height, sideRoom = 0, x, y }: FocusedCard,
  view: CanvasView,
  room: CanvasSize,
): CanvasView {
  const across = {
    length: CARD_WIDTH + sideRoom,
    margin: SIDE_MARGIN,
    start: x - CARD_WIDTH / 2,
  };
  const down = { length: height, margin: TOP_MARGIN, start: y };

  return {
    left: scrolledTo(across, view.left, room.width),
    top: Math.max(-FIRST_TOP, scrolledTo(down, view.top, room.height)),
  };
}

/** In the middle of the room, for a card that somebody came straight to. */
export function viewOn({ height, sideRoom = 0, x, y }: FocusedCard, room: CanvasSize): CanvasView {
  return {
    left: x + sideRoom / 2 - room.width / 2,
    top: Math.max(-FIRST_TOP, y + height / 2 - room.height / 2),
  };
}
