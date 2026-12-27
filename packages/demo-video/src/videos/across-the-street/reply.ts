import { ease, lerp, progress } from "../../kit/math/motion";
import { REPLY } from "./cast";
import { ASKER, cameraAt, deskAt, project, SCREEN, time, unproject, type Point } from "./timeline";

/** The laptop's page is laid out at this width, then scaled onto the screen's hole. */
export const PAGE = { height: 1000, width: 1600 };
/** The message is as wide as the bubble you lift from it. */
export const CARD = { left: 60, pixel: 3.7, top: 50, width: 282 };

export function pageAt(seconds: number) {
  const camera = deskAt(seconds);

  if (camera === null) {
    return null;
  }

  const { scale, x, y } = project(
    { x: SCREEN.x - SCREEN.width / 2, y: SCREEN.y + SCREEN.height / 2, z: SCREEN.z },
    camera,
  );
  return { left: x, scale: (scale * SCREEN.width) / PAGE.width, top: y };
}

const { copy, drop, enterReply } = time;
const RATIO = REPLY.height / REPLY.width;
/** The spot of the bubble the cursor holds, as shares of its size. */
const GRIP = { x: 0.3, y: 0.88 };
const LIFT = { at: copy + 0.12, duration: 0.45 };
const CARRY = { at: copy + 0.42, duration: drop - copy - 0.42 };
const HELD_WIDTH = 960;

interface Flat extends Point {
  width: number;
}

function gripOf({ width, x, y }: Flat): Point {
  return { x: x + (GRIP.x - 0.5) * width, y: y + (GRIP.y - 0.5) * width * RATIO };
}

const landed = (seconds: number): Flat => {
  const [x, y, z] = REPLY.centre;
  const spot = project({ x, y, z }, cameraAt(seconds));
  return { width: REPLY.width * spot.scale, x: spot.x, y: spot.y };
};

const copyPage = pageAt(copy);

if (copyPage === null) {
  throw new Error("The laptop has to be in the frame when you press Copy.");
}

const start: Flat = (() => {
  const { left, scale, top } = copyPage;
  const width = CARD.width * CARD.pixel * scale;
  return {
    width,
    x: left + CARD.left * scale + width / 2,
    y: top + CARD.top * scale + (width * RATIO) / 2,
  };
})();

/** Where the cursor clicks Copy: the middle of the button's lower edge, on the screen at `copy`. */
export const COPY_POINT: Point = (() => {
  const { left, scale, top } = copyPage;
  return {
    x: left + (CARD.left + 54 * CARD.pixel) * scale,
    y: top + (CARD.top + 119 * CARD.pixel) * scale,
  };
})();

function flatAt(seconds: number): Flat {
  const lift = progress(seconds, { ...LIFT, easing: ease.travel });
  const width = lerp(start.width * (1 + 0.02 * Math.min(1, lift * 4)), HELD_WIDTH, lift);
  const held: Flat = {
    width,
    x: lerp(start.x, COPY_POINT.x + (0.5 - GRIP.x) * HELD_WIDTH, lift),
    y: lerp(start.y, COPY_POINT.y + (0.5 - GRIP.y) * HELD_WIDTH * RATIO, lift),
  };
  const carry = progress(seconds, { ...CARRY, easing: ease.travel });
  const home = landed(seconds);
  const arc = Math.sin(Math.PI * carry);
  return {
    width: lerp(held.width, home.width, carry) * (1 - 0.1 * arc),
    x: lerp(held.x, home.x, carry) + arc * 130,
    y: lerp(held.y, home.y, carry) - arc * 90,
  };
}

const SWING_STEP = 1 / 120;
const SWING_REACH = 1.1;

/** The bubble hangs from the cursor: its lean follows the hand's sideways pull, a little late. */
function swingAt(seconds: number): number {
  let lean = 0;

  for (let back = 0; back < SWING_REACH; back += SWING_STEP) {
    const then = seconds - back;
    const speed = (flatAt(then).x - flatAt(then - SWING_STEP).x) / SWING_STEP;
    const before = (flatAt(then - SWING_STEP).x - flatAt(then - 2 * SWING_STEP).x) / SWING_STEP;
    const pull = (speed - before) / SWING_STEP;
    lean += pull * Math.exp(-4.6 * back) * Math.sin(8.5 * back) * SWING_STEP;
  }

  return Math.max(-0.2, Math.min(0.2, lean * 0.00042));
}

export interface ReplyPose {
  alpha: number;
  glow: number;
  position: readonly [number, number, number];
  rotation: number;
  scale: number;
}

/** Nearer than anything in your room, so the bubble you carry passes in front of it all. */
const DISTANCE = 0.1;

export function replyAt(seconds: number): ReplyPose | null {
  if (seconds < LIFT.at || seconds > enterReply + 0.45) {
    return null;
  }

  const camera = cameraAt(seconds);
  const lens = deskAt(seconds) ?? camera;
  const flat = flatAt(seconds);
  const loose = progress(seconds, { at: CARRY.at, duration: 0.35, easing: ease.travel });
  const rotation = swingAt(seconds) * loose;
  const inside = progress(seconds, { at: enterReply, duration: 0.42, easing: ease.exit });
  const [tipX, tipY] = REPLY.tail.tip;
  const unit = flat.width / REPLY.width;
  const grip = gripOf(flat);
  const armX = flat.x + tipX * unit - grip.x;
  const armY = flat.y - tipY * unit - grip.y;
  const tip = {
    x: grip.x + armX * Math.cos(rotation) + armY * Math.sin(rotation),
    y: grip.y - armX * Math.sin(rotation) + armY * Math.cos(rotation),
  };
  const doorway = project({ x: ASKER.x + 0.1, y: ASKER.y - 0.35, z: REPLY.centre[2] }, camera);
  const spot = unproject(
    { x: lerp(tip.x, doorway.x, inside), y: lerp(tip.y, doorway.y, inside) },
    DISTANCE,
    lens,
  );
  const perPixel = sizeOfPixel(DISTANCE);

  return {
    alpha: progress(seconds, { at: LIFT.at, duration: 0.05, easing: ease.linear }),
    glow: progress(seconds, { at: drop - 0.7, duration: 0.7 }) * (1 - inside),
    position: [spot.x, spot.y, spot.z],
    rotation,
    scale: unit * perPixel * (1 - inside),
  };
}

function sizeOfPixel(distance: number): number {
  return 1 / project({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: distance }).scale;
}

export function handAt(seconds: number): Point {
  return gripOf(flatAt(seconds));
}
