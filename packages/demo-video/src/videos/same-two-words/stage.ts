export const VIDEO_ID = "same-two-words";
export const FRAME = { height: 1080, width: 1920 };
export const ORIGIN = { x: 860, y: 465 };
export const ZOOM = 4.8;
export const LINE = 22;
export const PHRASE = "route spreadsheet";
export const TEXT_CLASS = "text-sm/5.5";

/** The eye sits above the scene and looks straight ahead, so faces turned to it stay undistorted. */
export const EYE = { distance: 2600, screenY: 200 };
const EYE_HEIGHT = FRAME.height / 2 - EYE.screenY;

export const PLANET = { radius: 2100, x: 40, y: -85 };
export const RADIANS = Math.PI / 180;

export function depthScale(z: number): number {
  return (EYE.distance - z) / EYE.distance;
}

export interface Point {
  x: number;
  y: number;
}

export function worldAt(x: number, y: number, z: number): [number, number, number] {
  const scale = depthScale(z);
  return [(x - FRAME.width / 2) * scale, EYE_HEIGHT + (EYE.screenY - y) * scale, z];
}

export interface ScreenRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface Placed {
  height: number;
  position: [number, number, number];
  width: number;
}

export function placeRect({ height, width, x, y }: ScreenRect, z: number): Placed {
  const scale = depthScale(z);
  return {
    height: height * scale,
    position: worldAt(x + width / 2, y + height / 2, z),
    width: width * scale,
  };
}

export const PHRASE_LEFT = 585;
export const BOARD = { height: 520, width: 960, x: 500, y: 78 };
/** The board's text sits a little higher than the words, clear of the lorry's roof. */
export const BOARD_LIFT = 27;
export const PHONE = { height: 640, width: 960, x: 490, y: 28 };
export const COPY = { x: 1262, y: 226 };
export const FIELD = { x: 940, y: 465 };
export const SEND = { x: 1318, y: 500 };
