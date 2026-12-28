import { beat, ease, lerp, progress } from "./motion";

export interface CameraTilt {
  x?: number;
  y?: number;
  z?: number;
}

export interface CameraShot {
  at: number;
  easing?: (value: number) => number;
  focus?: string;
  move?: number;
  tilt?: CameraTilt;
  x: number;
  y: number;
  zoom?: number;
}

export type CameraShots = readonly [CameraShot, ...CameraShot[]];

export interface CameraPose {
  tiltX: number;
  tiltY: number;
  tiltZ: number;
  x: number;
  y: number;
  zoom: number;
}

function follow(shots: CameraShots, seconds: number, read: (shot: CameraShot) => number): number {
  const [first, ...rest] = shots;
  let settled = (_: number): number => read(first);

  for (const shot of rest) {
    if (shot.at > seconds) {
      break;
    }

    const before = settled;
    const { at, easing = ease.camera, move = beat.camera } = shot;
    const from = before(at);
    settled = (time) =>
      move === 0
        ? read(shot)
        : lerp(from, read(shot), progress(time, { at, duration: move, easing }));
  }

  return settled(seconds);
}

export function cameraAt(shots: CameraShots, seconds: number): CameraPose {
  const at = (read: (shot: CameraShot) => number) => follow(shots, seconds, read);

  return {
    tiltX: at(({ tilt }) => tilt?.x ?? 0),
    tiltY: at(({ tilt }) => tilt?.y ?? 0),
    tiltZ: at(({ tilt }) => tilt?.z ?? 0),
    x: at(({ x }) => x),
    y: at(({ y }) => y),
    zoom: Math.exp(at(({ zoom }) => Math.log(zoom ?? 1))),
  };
}

export function sharpnessAt(shots: CameraShots, seconds: number, id: string): number {
  return follow(shots, seconds, ({ focus }) => (focus === undefined || focus === id ? 1 : 0));
}
