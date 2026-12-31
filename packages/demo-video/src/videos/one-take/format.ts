import { createContext, useContext } from "react";
import type { CursorStops } from "../../kit/math/cursor";
import { progress } from "../../kit/math/motion";
import { along, swell, type Path } from "./path";
import { at, TAKE } from "./timeline";

export interface CameraPose {
  x: number;
  y: number;
  zoom: number;
}

export interface RidgePlace {
  scale: number;
  swell: number;
  travel: number;
  x: number;
  y: number;
}

type Shot = Record<"depth" | "x" | "y", number>;

/**
 * Where things stand and how the camera moves for one shape of frame. The times are shared, in
 * `timeline.ts`. Everything but `frame`, `pointer`, `skyline` and `sun` is measured in the app's own
 * pixels, and the camera does the enlarging.
 */
export interface Format {
  card: {
    form: number;
    formWidth: number;
    line: number;
    radius: number;
    width: number;
  };
  /** From her post on, the camera and the sheets travel along the valley together. */
  carry: Path<Record<"x", number>>;
  frame: { height: number; width: number };
  head: { form: string; heading: string; intro: string; logo: { left: number; top: number } };
  /** Shows the app's own phone layout from the search on. */
  isPhone: boolean;
  /**
   * `entry` is how far to the right of its place the panel starts. `x` and `y` are where its message
   * begins. `top` is what stands above that, and `signals` as much as it shows below. The push cuts
   * both away. `spare` is the row that "Sent" leaves empty.
   */
  panel: {
    entry: number;
    message: number;
    radius: number;
    signals: number;
    spare: number;
    top: number;
    width: number;
    x: number;
    y: number;
  };
  pointer: number;
  post: { height: number; radius: number; width: number };
  postPath: Path<Record<"scale" | "x" | "y", number>>;
  ridges: Record<"farPlace" | "middlePlace" | "nearPlace", RidgePlace>;
  /** On the way home the camera rises: the sent message sinks out of the frame, the next website follows. */
  rise: number;
  /** `face` is the corner of a photo inside its row. */
  row: { face: Record<"x" | "y", number>; height: number; top: number };
  shots: Path<Shot>;
  skyline: number;
  /** Points move with the travelling frame, so a resting cursor stays put on the screen. */
  stops: CursorStops;
  sun: { horizon: number; noon: number };
}

export const zoom = Math.log;

const FormatContext = createContext<Format | null>(null);

export const FormatProvider = FormatContext.Provider;

export function useFormat(): Format {
  const format = useContext(FormatContext);

  if (format === null) {
    throw new Error("The scene needs a format.");
  }

  return format;
}

export function riseAt({ rise }: Format, seconds: number): number {
  return rise * progress(seconds, { at: at.home, duration: TAKE.home, easing: swell });
}

export function carryAt({ carry }: Format, seconds: number): number {
  return along(carry, seconds).x;
}

export function cameraPose(format: Format, seconds: number): CameraPose {
  const { depth, x, y } = along(format.shots, seconds);
  return { x: x + carryAt(format, seconds), y, zoom: Math.exp(depth) };
}
