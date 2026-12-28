import { mistAt, type SceneWay } from "./crossing";
import { noArea, type SceneFrame, type SoftArea } from "./engine";
import { cirrusGapFor, standsAboveFog, standsOnSky, type WindowSize } from "./frame";
import { mix, smoothstep, type Vec4 } from "./maths";
import type { InkZone, SceneTheme } from "./steps";

/** Text below the card, in css pixels from the corner of the scene: x, y, width, height. */
export type TextBox = Vec4;

interface Area {
  /** How much of it is still there, after the text has moved on. */
  amount: number;
  box: TextBox;
  /** The share of mist, for dark text. Without any it is all shadow, for white text. */
  mist: number;
  /** Dark text on a bright sky reads by itself. */
  needsMist: number;
}

export type BackingFrame = Pick<
  SceneFrame,
  "cirrusGap" | "mist" | "shade" | "shadeGround" | "shadeSky"
>;

const GROUND_SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.55, light: 0.45 };
const JUMP = 24;
/** A larger step of the mist than any light takes in one frame: the text has moved to another zone. */
const OTHER_ZONE = 0.5;
const MIST = 0.8;
/** The dark theme's fog is darker by itself: a full, narrow shadow would look like a hole in it. */
const SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.89, light: 1 };
const SMALL_SHADE: Readonly<Record<SceneTheme, number>> = { dark: 0.93, light: 1 };
const SHADE_WIDTH: Readonly<Record<SceneTheme, number>> = { dark: 1.45, light: 1 };

/** Sky and sunlit rock take the ink of the sky, only fog takes the ink of the ground. */
export function zoneBelowCard(box: TextBox | null, view: Vec4, size: WindowSize): InkZone {
  return box !== null && standsAboveFog(box, view, size) ? "sky" : "ground";
}

/**
 * Keeps text below the card readable: a cloud's shadow lies behind white text, a wisp of mist behind
 * dark text, wherever the layout or a scroll puts it. Where the light crosses from one ink to the
 * other, the shadow turns into mist with it.
 */
export class TextBacking {
  private areas: readonly [Area, Area] = [
    { amount: 0, box: [0, 0, 0, 0], mist: 0, needsMist: 1 },
    { amount: 0, box: [0, 0, 0, 0], mist: 0, needsMist: 1 },
  ];
  private mayJump = true;

  /** The next jump of the text is a change of layout, not a scroll. */
  public expectJump(): void {
    this.mayJump = true;
  }

  public follow(
    box: TextBox | null,
    way: SceneWay,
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

    const mist = mistAt(way[zoneBelowCard(box, view, size)]);
    const needsMist = standsOnSky(box, view, size) ? 0 : 1;
    const jump = Math.hypot(box[0] - current.box[0], box[1] - current.box[1]);

    const isElsewhere = this.mayJump && jump > JUMP;

    // The ink changes in one frame, so its backing does too. Only a place the text has left fades.
    if (isElsewhere || Math.abs(mist - current.mist) > OTHER_ZONE) {
      current.amount = isElsewhere ? current.amount : 0;
      other.needsMist = needsMist;
      this.areas = [other, current];
      this.mayJump = false;
    }

    const [shown] = this.areas;

    shown.amount = 1;
    shown.box = box;
    shown.mist = mist;
    shown.needsMist += (needsMist - shown.needsMist) * (1 - Math.exp(-seconds / 0.07));
  }

  public frame(view: Vec4, size: WindowSize, theme: SceneTheme): BackingFrame {
    const small = size.width < 1024 || size.width / size.height < 1.25;
    const perPixel = view[2] / size.width;
    const [first, second] = this.areas;
    const middle = ({ box }: Area) => ({
      x: view[0] + (box[0] + box[2] / 2) * perPixel,
      y: view[1] + (box[1] + box[3] / 2) * perPixel,
    });
    const area = (from: Area, spread: number, strength: number): SoftArea => {
      if (strength === 0) {
        return noArea;
      }

      const { x, y } = middle(from);
      const width = small ? mix(95, 210, smoothstep(230, 380, y)) : 210;
      const half = spread * width * Math.max(1, perPixel);

      return [x, y, 1 / half, from.amount * strength];
    };
    const mist = (from: Area) => area(from, 0.8, MIST * from.mist * from.needsMist);
    const shade = (from: Area) =>
      area(from, SHADE_WIDTH[theme], (small ? SMALL_SHADE[theme] : SHADE[theme]) * (1 - from.mist));

    return {
      cirrusGap: cirrusGapFor(size),
      mist: [mist(first), mist(second)],
      shade: [shade(first), shade(second)],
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
