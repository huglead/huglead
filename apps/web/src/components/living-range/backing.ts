import { noArea, type SceneFrame, type SoftArea } from "./engine";
import { cirrusGapFor, standsAboveFog, standsOnSky, type WindowSize } from "./frame";
import { mix, smoothstep, type Vec4 } from "./maths";
import type { SceneInk, SceneInks, SceneTheme } from "./steps";

/** Text below the card, in css pixels from the corner of the scene: x, y, width, height. */
export type TextBox = Vec4;

interface Area {
  amount: number;
  box: TextBox;
  ink: SceneInk;
  /** Dark text on a bright sky reads by itself. */
  needed: boolean;
}

export type BackingFrame = Pick<
  SceneFrame,
  "cirrusGap" | "mist" | "shade" | "shadeGround" | "shadeSky"
>;

const GROUND_SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.55, light: 0.45 };
const JUMP = 24;
const MIST = 0.8;
/** The dark theme's fog is darker by itself: a full, narrow shadow would look like a hole in it. */
const SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.89, light: 1 };
const SMALL_SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.93, light: 1 };
const SHADE_WIDTH: Readonly<Record<SceneTheme, number>> = { dark: 1.45, light: 1 };

/** Sky and sunlit rock take the ink of the sky, only fog takes the ink of the ground. */
export function inkBelowCard(
  inks: SceneInks,
  box: TextBox | null,
  view: Vec4,
  size: WindowSize,
): SceneInk {
  return box !== null && standsAboveFog(box, view, size) ? inks.sky : inks.ground;
}

/**
 * Keeps text below the card readable: a cloud's shadow lies behind light text, a wisp of mist behind
 * dark text, wherever the layout or a scroll puts it.
 */
export class TextBacking {
  private areas: readonly [Area, Area] = [
    { amount: 0, box: [0, 0, 0, 0], ink: "light", needed: true },
    { amount: 0, box: [0, 0, 0, 0], ink: "light", needed: true },
  ];
  private mayJump = true;

  /** The next jump of the text is a change of layout, not a scroll. */
  public expectJump(): void {
    this.mayJump = true;
  }

  public follow(
    box: TextBox | null,
    inks: SceneInks,
    view: Vec4,
    size: WindowSize,
    seconds: number,
  ): void {
    const [current, other] = this.areas;
    const fading = Math.exp(-seconds / 0.2);

    other.amount *= fading;

    if (box === null) {
      current.amount *= fading;
      this.mayJump = true;

      return;
    }

    const ink = inkBelowCard(inks, box, view, size);
    const jump = Math.hypot(box[0] - current.box[0], box[1] - current.box[1]);

    if (ink !== current.ink || (this.mayJump && jump > JUMP)) {
      other.amount = 0;
      this.areas = [other, current];
      this.mayJump = false;
    }

    const [shown] = this.areas;

    shown.box = box;
    shown.ink = ink;
    shown.needed = ink === "light" || !standsOnSky(box, view, size);
    shown.amount += ((shown.needed ? 1 : 0) - shown.amount) * (1 - Math.exp(-seconds / 0.07));
  }

  public frame(view: Vec4, size: WindowSize, theme: SceneTheme): BackingFrame {
    const small = size.width < 1024 || size.width / size.height < 1.25;
    const perPixel = view[2] / size.width;
    const [first, second] = this.areas;
    const middle = ({ box }: Area) => ({
      x: view[0] + (box[0] + box[2] / 2) * perPixel,
      y: view[1] + (box[1] + box[3] / 2) * perPixel,
    });
    const area = (from: Area, wanted: SceneInk): SoftArea => {
      if (from.ink !== wanted) {
        return noArea;
      }

      const { x, y } = middle(from);
      const strength = wanted === "dark" ? MIST : small ? SMALL_SHADE[theme] : SHADE[theme];
      const width = small ? mix(95, 210, smoothstep(230, 380, y)) : 210;
      const spread = wanted === "dark" ? 0.8 : SHADE_WIDTH[theme];
      const half = spread * width * Math.max(1, perPixel);

      return [x, y, 1 / half, from.amount * strength];
    };

    return {
      cirrusGap: cirrusGapFor(size),
      mist: [area(first, "dark"), area(second, "dark")],
      shade: [area(first, "light"), area(second, "light")],
      shadeGround: small ? 0.62 : GROUND_SHADE[theme],
      shadeSky: smallSkyShade(size, small, middle(first).y),
    };
  }
}

function smallSkyShade({ width }: WindowSize, small: boolean, y: number): number {
  if (!small) {
    return 0.45;
  }

  return width < 640 ? 0.12 : Math.max(0.12, 0.34 * smoothstep(100, 420, y));
}
