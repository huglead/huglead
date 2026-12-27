import { useLoader } from "@react-three/fiber";
import { FileLoader, Quaternion, Vector3 } from "three";
import { tiles, type Tile } from "./tiles";

const FPS = 30;
const VALUES = 7;
const POSITION_UNIT = 1 / 8;
const TURN_UNIT = 1 / 32767;
const FILE = new URL("collapse.bin", import.meta.url).href;

export interface Pose {
  position: Vector3;
  turn: Quaternion;
}

export type Collapse = Int16Array;

export function useCollapse(): Collapse {
  const file = useLoader(FileLoader, FILE, (loader) => loader.setResponseType("arraybuffer"));

  if (!(file instanceof ArrayBuffer)) {
    throw new Error("collapse.bin did not load as bytes.");
  }

  return new Int16Array(file);
}

function savedPose(collapse: Collapse, tile: Tile, frame: number): Pose {
  const start = (frame * tiles.length + tile.index) * VALUES;
  const [x = 0, y = 0, z = 0, turnX = 0, turnY = 0, turnZ = 0, turnW = 1] = collapse.subarray(
    start,
    start + VALUES,
  );

  return {
    position: new Vector3(x, y, z).multiplyScalar(POSITION_UNIT),
    turn: new Quaternion(turnX, turnY, turnZ, turnW).set(
      turnX * TURN_UNIT,
      turnY * TURN_UNIT,
      turnZ * TURN_UNIT,
      turnW * TURN_UNIT,
    ),
  };
}

export function collapsePose(collapse: Collapse, tile: Tile, seconds: number): Pose {
  const last = collapse.length / (VALUES * tiles.length) - 1;
  const frame = Math.min(last, Math.max(0, seconds * FPS));
  const before = Math.floor(frame);
  const from = savedPose(collapse, tile, before);
  const to = savedPose(collapse, tile, Math.min(last, before + 1));

  return {
    position: from.position.lerp(to.position, frame - before),
    turn: from.turn.slerp(to.turn, frame - before).normalize(),
  };
}
