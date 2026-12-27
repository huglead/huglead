import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { ease, lerp, progress } from "../../kit/math/motion";
import { LINES } from "./faces";
import { bend, creaseAt, type Point } from "./paper";
import { foldPoint, foldStateAt, grips, SHEET } from "./plane";
import { POST } from "./slips";
import { CENTER, ringRadius, sweepAngle } from "./sweep";
import { flight, folds, letter, pen } from "./timeline";

const LETTER_REST = 5;

export interface Layout {
  letter: Point;
  lines: readonly Line[];
  mark: { from: Point; to: Point };
}

export interface Line {
  left: number;
  right: number;
}

const HEADING = 0.13;
const PIVOT = new Vector3(-60, 0, 40);

function thrownBy(seconds: number): number {
  const age = Math.max(0, seconds - flight.throwAt);
  const push = flight.release - flight.throwAt;
  const speed = 1850;
  return age < push ? (0.5 * speed * age * age) / push : speed * (age - push / 2);
}

export function letterMatrix(seconds: number, layout: Layout): Matrix4 {
  const slid = 1 - progress(seconds, { ...letter, easing: ease.panel });
  const lifted = progress(seconds, { at: flight.lift, duration: 0.42, easing: ease.travel });
  const pulled = progress(seconds, { at: flight.pull, duration: 0.34, easing: ease.travel });
  const thrown = thrownBy(seconds);
  const age = Math.max(0, seconds - flight.throwAt);
  const yaw = -0.24 * slid + HEADING * lifted + 0.34 * age * age;
  const forward = thrown - 190 * pulled;
  const heading = HEADING + 0.1 * age * age;
  const rotation = new Quaternion().setFromEuler(
    new Euler(
      -0.1 * lifted + 0.5 * age * age,
      -0.07 * lifted - 0.1 * pulled - 0.12 * Math.min(1, age * 3),
      yaw,
      "ZYX",
    ),
  );
  const position = new Vector3(
    layout.letter.x + 1750 * slid - 70 * lifted + forward * Math.cos(heading),
    layout.letter.y - 260 * slid - 30 * lifted + forward * Math.sin(heading),
    LETTER_REST + 210 * slid + 110 * lifted + 30 * pulled + 190 * age + 170 * age * age,
  );
  const turned = PIVOT.clone().applyQuaternion(rotation);
  position.add(PIVOT).sub(turned);
  return new Matrix4().compose(position, rotation, new Vector3(1, 1, 1));
}

export function letterWarp(seconds: number): (point: Vector3) => void {
  const slid = 1 - progress(seconds, { ...letter, easing: ease.panel });
  const wave = 1 - progress(seconds, { at: letter.at + 0.2, duration: 1, easing: ease.travel });
  const stiff = 1 - progress(seconds, { at: folds.topCorner.at - 0.1, duration: 0.5 });

  return (point) => {
    const lift = Math.max(0, point.x / SHEET.width - point.y / SHEET.height - 0.72);

    if (wave > 0) {
      bend(point, creaseAt({ x: -SHEET.width / 2 + 420, y: 0 }, Math.PI / 2 + 0.25), {
        angle: 0.9 * wave,
        radius: 420,
      });
      point.z += slid * 40 * Math.sin(point.x / 170 + seconds * 9);
    }

    point.z += stiff * 260 * lift * lift;
  };
}

const TIP_AXIS = new Vector3(0.76, 0.2, 0.62).normalize();
const UP = new Vector3(0, 1, 0);
const EYE = new Vector3(0, -0.4, 0.92);
const PEN_RADIUS = 50;
function facingAngle(axis: Vector3): number {
  const { x, z } = EYE.clone().applyQuaternion(spun(axis, 0).invert());
  return Math.atan2(-z, x);
}

const PRINT_ANGLE = facingAngle(TIP_AXIS);

export interface PenPose {
  isHere: boolean;
  position: Vector3;
  rotation: Quaternion;
}

function spun(axis: Vector3, angle: number): Quaternion {
  return new Quaternion()
    .setFromUnitVectors(UP, axis)
    .multiply(new Quaternion().setFromAxisAngle(UP, angle));
}

type Pose = Pick<PenPose, "position" | "rotation">;

function sweeping(seconds: number): Pose {
  const angle = sweepAngle(seconds);
  const away = 1 - progress(seconds, { at: pen.enter, duration: 0.3, easing: ease.panel });
  const axis = new Vector3(Math.cos(angle), Math.sin(angle), 0.09).normalize();
  const radius = ringRadius(angle) + 1150 * away;
  return {
    position: new Vector3(
      CENTER.x + radius * Math.cos(angle),
      CENTER.y + radius * Math.sin(angle),
      PEN_RADIUS + 14 + 260 * away,
    ),
    rotation: spun(axis, facingAngle(axis)),
  };
}

function marking(seconds: number, { mark }: Layout): Pose {
  const swipe = progress(seconds, {
    at: pen.swipe,
    duration: pen.swipeTime,
    easing: ease.travel,
  });
  return {
    position: new Vector3(
      lerp(mark.from.x, mark.to.x, swipe),
      lerp(mark.from.y, mark.to.y, swipe),
      POST.z - 6,
    ),
    rotation: spun(TIP_AXIS, PRINT_ANGLE - 0.16 + 0.32 * swipe),
  };
}

const STROKE_SHARE = 0.76;
const LINE_TIME = pen.writeTime / LINES.count;

export function writtenTo(seconds: number, lines: readonly Line[]): number[] {
  return lines.map(({ left, right }, index) => {
    const share = progress(seconds, {
      at: pen.write + index * LINE_TIME,
      duration: LINE_TIME * STROKE_SHARE,
      easing: ease.linear,
    });
    return share === 0 ? -1 : lerp(left, right, share);
  });
}

function writing(seconds: number, layout: Layout): Pose {
  const { lines } = layout;
  const last = lines.length - 1;
  const row = Math.min(last, Math.max(0, Math.floor((seconds - pen.write) / LINE_TIME)));
  const line = lines[row] ?? { left: 0, right: 1 };
  const next = lines[row + 1];
  const at = pen.write + row * LINE_TIME;
  const stroke = LINE_TIME * STROKE_SHARE;
  const written = progress(seconds, { at, duration: stroke, easing: ease.linear });
  const back = next
    ? progress(seconds, {
        at: at + stroke,
        duration: LINE_TIME - stroke,
        easing: ease.travel,
      })
    : 0;
  const x = lerp(lerp(line.left, line.right, written), next?.left ?? line.right, back);
  const wiggle = Math.sin(Math.PI * written) ** 0.4 * Math.sin(written * 2 * Math.PI * 4.5);
  const down = LINES.first + (row + back) * LINES.pitch - wiggle * 20;
  const nib = new Vector3((x - 0.5) * SHEET.width, SHEET.height / 2 - down, 0);
  nib.applyMatrix4(letterMatrix(seconds, layout));
  nib.z += 2 + 26 * Math.sin(Math.PI * back);
  return {
    position: nib,
    rotation: spun(TIP_AXIS, PRINT_ANGLE - 0.1 + 0.2 * x),
  };
}

function between(from: Pose, to: Pose, share: number, arc: number): Pose {
  const position = from.position.clone().lerp(to.position, share);
  position.z += arc * Math.sin(Math.PI * share);
  return { position, rotation: from.rotation.clone().slerp(to.rotation, share) };
}

const SWEPT = pen.sweep + pen.sweepTime;
const WRITTEN = pen.write + pen.writeTime - LINE_TIME * (1 - STROKE_SHARE);
const PEN_OUT = { at: WRITTEN + 0.04, duration: 0.6, easing: ease.exit };

export function penAt(seconds: number, layout: Layout): PenPose {
  const isHere = seconds > pen.enter && seconds < PEN_OUT.at + PEN_OUT.duration;

  if (seconds < pen.land) {
    const drop = progress(seconds, {
      at: SWEPT - 0.06,
      duration: pen.land - SWEPT + 0.06,
      easing: ease.travel,
    });
    return { isHere, ...between(sweeping(seconds), marking(seconds, layout), drop, 150) };
  }

  if (seconds < pen.write) {
    const leave = progress(seconds, {
      at: pen.leave,
      duration: pen.write - pen.leave,
      easing: ease.travel,
    });
    return { isHere, ...between(marking(seconds, layout), writing(seconds, layout), leave, 330) };
  }

  const pose = writing(seconds, layout);
  const out = progress(seconds, PEN_OUT);
  pose.position.add(new Vector3(1500 * out, 420 * out, 520 * out));
  return { isHere, ...pose };
}

export interface CursorPose {
  isHere: boolean;
  position: Vector3;
  press: number;
  sway: number;
}

type Grip = keyof typeof grips;

interface Hold {
  from: number;
  grip: Grip;
  to: number;
}

const holds: readonly Hold[] = [
  ...(["topCorner", "bottomCorner", "topEdge", "bottomEdge"] as const).map((grip) => ({
    from: folds[grip].at - 0.05,
    grip,
    to: folds[grip].at + folds[grip].duration - 0.03,
  })),
  { from: folds.half.at - 0.05, grip: "half", to: folds.wings.at + folds.wings.duration - 0.02 },
  { from: flight.grab, grip: "tail", to: flight.release },
];

const CURSOR_IN = { at: 6.2, from: new Vector3(1150, -760, 160) };
const CURSOR_OUT = { at: flight.release + 0.42, duration: 0.55 };

function gripPoint(grip: Grip, seconds: number, layout: Layout): Vector3 {
  const { x, y } = grips[grip];
  const point = new Vector3(x, y, 0);
  foldPoint(point, foldStateAt(seconds));
  point.applyMatrix4(letterMatrix(seconds, layout));
  point.z += grip === "tail" ? 34 : 0;
  return point;
}

export function cursorAt3D(seconds: number, layout: Layout): CursorPose {
  const isHere = seconds > CURSOR_IN.at && seconds < CURSOR_OUT.at + CURSOR_OUT.duration;
  let from = CURSOR_IN.from;
  let leftAt = CURSOR_IN.at;

  for (const { from: start, grip, to } of holds) {
    if (seconds < start) {
      const share = progress(seconds, {
        at: leftAt,
        duration: start - leftAt,
        easing: ease.travel,
      });
      const target = gripPoint(grip, start, layout);
      const position = from.clone().lerp(target, share);
      const arc = Math.sin(Math.PI * share);
      const distance = from.distanceTo(target);
      position.z += 14 + (46 + distance * 0.05) * arc;
      position.x += distance * 0.1 * arc;
      return { isHere, position, press: 0, sway: 0.35 * arc };
    }

    if (seconds < to) {
      const press = Math.min(
        progress(seconds, { at: start, duration: 0.1 }),
        1 - progress(seconds, { at: to - 0.08, duration: 0.08 }),
      );
      const position = gripPoint(grip, seconds, layout);
      position.z += 14 - 8 * press;
      return { isHere, position, press, sway: 0 };
    }

    from = gripPoint(grip, to, layout);
    leftAt = to;
  }

  const follow = progress(seconds, { at: leftAt, duration: 0.5 });
  const out = progress(seconds, { ...CURSOR_OUT, easing: ease.exit });
  const position = from.clone();
  position.x += 150 * follow + 500 * out;
  position.y += 60 * follow - 1300 * out;
  position.z += 14 + 60 * follow;
  return { isHere, position, press: 0, sway: 0.2 * out };
}
