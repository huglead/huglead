import { useLayoutEffect, useMemo, useRef } from "react";
import { random } from "remotion";
import {
  BoxGeometry,
  Color,
  IcosahedronGeometry,
  Matrix4,
  Vector3,
  type InstancedMesh,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { ease, progress, springAt } from "../../kit/math/motion";
import { board, cityPlace, groundOf, onBoard } from "./city-plan";
import { TILE, tiles } from "./tiles";
import { props } from "./timeline";

interface Block {
  color: Color;
  growsAt: number;
  height: number;
  place: Vector3;
  size: readonly [width: number, length: number];
}

const wallColors = ["#dfe5f0", "#d3dbe9", "#e8ecf4", "#c9d4e6"].map((color) => new Color(color));
const treeColors = ["#4fa873", "#3d9562", "#66b985"].map((color) => new Color(color));

function pick(colors: readonly Color[], seed: string): Color {
  return colors[Math.floor(random(seed) * colors.length)] ?? new Color();
}

function growTime(column: number, seed: string): number {
  return props.cityIn + 1.1 + 0.04 * Math.abs(column - 6) + 0.2 * random(`${seed}-grow`);
}

const houses: readonly Block[] = tiles
  .filter((tile) => groundOf(tile) === "land")
  .flatMap((tile) => {
    const count = tile.width < TILE.wide ? 1 : 3;
    const slot = (tile.width - 26) / count;

    return Array.from({ length: count }, (_, index): Block | null => {
      const seed = `house-${tile.index}-${index}`;

      if (count > 1 && random(`${seed}-empty`) < 0.16) {
        return null;
      }

      const width = slot * (0.62 + 0.24 * random(`${seed}-width`));
      const length = 34 + 20 * random(`${seed}-length`);
      const place = cityPlace(tile);
      place.x += (index - (count - 1) / 2) * slot;
      place.y += -8 + 12 * (random(`${seed}-y`) - 0.5);
      place.z = TILE.depth;
      return {
        color: pick(wallColors, seed),
        growsAt: growTime(tile.column, seed),
        height: 12 + 34 * random(`${seed}-height`) ** 2,
        place,
        size: [width, length],
      };
    }).filter((house) => house !== null);
  });

const trees: readonly Block[] = tiles
  .filter((tile) => groundOf(tile) === "park")
  .flatMap((tile) =>
    Array.from({ length: 7 }, (_, index) => {
      const seed = `tree-${tile.index}-${index}`;
      const place = cityPlace(tile);
      const size = 22 + 12 * random(`${seed}-size`);
      place.x += (random(`${seed}-x`) - 0.5) * (TILE.wide - 50);
      place.y += (random(`${seed}-y`) - 0.5) * (TILE.height - 40);
      place.z = TILE.depth + size * 0.3;
      return {
        color: pick(treeColors, seed),
        growsAt: growTime(tile.column, seed),
        height: size,
        place,
        size: [size, size] as const,
      };
    }),
  );

interface BlocksProps {
  blocks: readonly Block[];
  geometry: BoxGeometry | IcosahedronGeometry;
  isFlat?: boolean;
  seconds: number;
}

function Blocks({ blocks, geometry, isFlat = false, seconds }: Readonly<BlocksProps>) {
  const ref = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;

    if (mesh === null) {
      return;
    }

    const matrix = new Matrix4();
    const sunk = progress(seconds, { at: props.cityOut - 0.1, duration: 0.2, easing: ease.exit });

    for (const [index, { color, growsAt, height, place, size }] of blocks.entries()) {
      const grown = Math.max(0.001, springAt(seconds, growsAt, "physical") * (1 - sunk));
      const lifted = place.clone();
      lifted.z += (height * grown) / 2;
      matrix.compose(
        onBoard(lifted),
        board.turn,
        new Vector3(
          size[0] * Math.min(1, grown * 2),
          size[1] * Math.min(1, grown * 2),
          height * grown,
        ),
      );
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, color);
    }

    mesh.instanceMatrix.needsUpdate = true;

    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh
      args={[geometry, undefined, blocks.length]}
      castShadow
      frustumCulled={false}
      receiveShadow
      ref={ref}
    >
      <meshStandardMaterial flatShading={isFlat} roughness={0.6} />
    </instancedMesh>
  );
}

export function Buildings({ seconds }: Readonly<{ seconds: number }>) {
  const house = useMemo(() => new RoundedBoxGeometry(1, 1, 1, 2, 0.08), []);
  const tree = useMemo(() => new IcosahedronGeometry(0.62, 1), []);

  if (seconds < props.cityIn + 1 || seconds > props.cityOut + 0.1) {
    return null;
  }

  return (
    <>
      <Blocks blocks={houses} geometry={house} seconds={seconds} />
      <Blocks blocks={trees} geometry={tree} isFlat seconds={seconds} />
    </>
  );
}
