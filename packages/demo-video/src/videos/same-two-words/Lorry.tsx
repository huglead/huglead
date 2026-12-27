import { useMemo } from "react";
import { BufferAttribute, ShapeGeometry } from "three";
import { progress, springAt } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { clamp } from "./clamp";
import { CAB_FACE, MARK_FACE } from "./Faces";
import { groundDrop, OnPlanet } from "./OnPlanet";
import * as parts from "./parts";
import { Puffs } from "./Puffs";
import { extruded, outline, slab } from "./shapes";
import { ORIGIN, placeRect, PLANET, RADIANS, VIDEO_ID } from "./stage";
import { isDriving, joltAt, lorryAt, MARK_AT, planetAt, WRITE_AT } from "./timeline";

const DEPTH = 150;
const FRONT = DEPTH / 2;
const BLUE = "#1656f0";
const DEEP = "#0f3fb8";

const trailer = placeRect({ height: 150, width: 674, x: 540, y: 396 }, FRONT);
const chassis = placeRect({ height: 26, width: 900, x: 556, y: 540 }, FRONT);
const cab = placeRect({ height: 188, width: 262, x: 1224, y: 376 }, FRONT);
const sign = placeRect({ ...CAB_FACE, x: 1238, y: 488 }, FRONT + 2);
const mark = placeRect({ ...MARK_FACE, x: 1138, y: ORIGIN.y - MARK_FACE.height / 2 }, FRONT + 3);

const trailerGeometry = slab(trailer.width, trailer.height, DEPTH, 24);
const chassisGeometry = slab(chassis.width, chassis.height, DEPTH * 0.8, 10);
const cabGeometry = extruded(
  outline(
    [
      [0, 0],
      [cab.width, 0],
      [cab.width, 96],
      [cab.width - 62, cab.height],
      [0, cab.height],
    ],
    30,
  ),
  DEPTH,
);
const windowGeometry = new ShapeGeometry(
  outline(
    [
      [96, 92],
      [cab.width - 14, 92],
      [cab.width - 66, cab.height - 18],
      [96, cab.height - 18],
    ],
    16,
  ),
);
const WHEELS = [650, 752, 1086, 1290, 1408].map(
  (x) => placeRect({ height: 0, width: 0, x, y: 0 }, FRONT).position[0],
);
const WHEEL = 41;
const SPOKES = [0, 1, 2, 3, 4];

function Wheel({ roll, x }: Readonly<{ roll: number; x: number }>) {
  return (
    <group position={[x, PLANET.y - groundDrop(x) + WHEEL, 0]}>
      {[FRONT - 16, -FRONT + 16].map((z) => (
        <mesh castShadow key={z} position={[0, 0, z]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[WHEEL, WHEEL, 34, 36]} />
          <meshStandardMaterial color="#1b2740" roughness={0.8} />
        </mesh>
      ))}
      <group position={[0, 0, FRONT + 2]} rotation={[0, 0, roll]}>
        <mesh>
          <circleGeometry args={[24, 28]} />
          <meshStandardMaterial color="#ffffff" roughness={0.5} />
        </mesh>
        {SPOKES.map((spoke) => (
          <mesh
            key={spoke}
            position={[
              Math.cos((spoke * Math.PI * 2) / 5) * 14,
              Math.sin((spoke * Math.PI * 2) / 5) * 14,
              1,
            ]}
          >
            <circleGeometry args={[4.6, 12]} />
            <meshStandardMaterial color="#1b2740" />
          </mesh>
        ))}
      </group>
    </group>
  );
}

const markGeometry = (() => {
  const { height, width } = mark;
  const geometry = new ShapeGeometry(
    outline(
      [
        [-width / 2, -height / 2],
        [width / 2, -height / 2],
        [width / 2, height / 2],
        [-width / 2, height / 2],
      ],
      1,
    ),
  );
  const spots = geometry.getAttribute("position");
  const uv = new Float32Array(spots.count * 2);

  for (let index = 0; index < spots.count; index += 1) {
    uv[index * 2] = spots.getX(index) / width + 0.5;
    uv[index * 2 + 1] = spots.getY(index) / height + 0.5;
  }

  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  return geometry;
})();

/** The question mark drops in when the sentence fits, and turns into the reply's full stop. */
function EndMark({ seconds }: Readonly<{ seconds: number }>) {
  const question = useCardTexture(VIDEO_ID, "mark-ask");
  const stop = useCardTexture(VIDEO_ID, "mark-stop");
  const turn = progress(seconds, { at: WRITE_AT + 0.1, duration: 0.5 });
  const size = turn < 0.5 ? springAt(seconds, MARK_AT, "panel") : 1;

  if (seconds < MARK_AT || seconds > 11) {
    return null;
  }

  return (
    <mesh
      geometry={markGeometry}
      position={mark.position}
      scale={[size, size * Math.max(0.02, Math.abs(Math.cos(turn * Math.PI))), 1]}
    >
      <meshBasicMaterial map={turn < 0.5 ? question : stop} toneMapped={false} transparent />
    </mesh>
  );
}

function Cab({ seconds }: Readonly<{ seconds: number }>) {
  const wordmark = useCardTexture(VIDEO_ID, "cab");
  const jolt = joltAt(seconds);
  const hum = 1.6 * Math.sin(seconds * Math.PI * 2 * 7);
  const [x, y] = cab.position;
  const [signX, signY, signZ] = sign.position;
  const left = x - cab.width / 2;
  const bottom = y - cab.height / 2;

  return (
    <group position={[left, bottom + jolt * 12 + hum, 0]} rotation={[0, 0, -jolt * 0.055]}>
      <mesh castShadow geometry={cabGeometry} receiveShadow>
        <meshStandardMaterial color={BLUE} roughness={0.35} />
      </mesh>
      <mesh geometry={windowGeometry} position={[0, 0, FRONT + 2]}>
        <meshStandardMaterial color="#d9ecff" roughness={0.12} />
      </mesh>
      <mesh position={[signX - left, signY - bottom, signZ]}>
        <planeGeometry args={[sign.width, sign.height]} />
        <meshBasicMaterial map={wordmark} toneMapped={false} transparent />
      </mesh>
      <mesh
        castShadow
        geometry={parts.ball}
        position={[cab.width - 4, 34, 40]}
        scale={[12, 17, 17]}
      >
        <meshStandardMaterial color="#fff6c9" emissive="#ffe27a" emissiveIntensity={0.9} />
      </mesh>
    </group>
  );
}

export function Lorry({ seconds }: Readonly<{ seconds: number }>) {
  const right = lorryAt(seconds);
  const roll = useMemo(
    () => -((planetAt(seconds) + (right ?? 0)) * RADIANS * PLANET.radius) / WHEEL,
    [right, seconds],
  );

  if (right === null) {
    return null;
  }

  return (
    <OnPlanet right={clamp(right / -60) * -60}>
      <mesh
        castShadow
        geometry={trailerGeometry}
        position={[trailer.position[0], trailer.position[1], 0]}
        receiveShadow
      >
        <meshStandardMaterial color={BLUE} roughness={0.35} />
      </mesh>
      <mesh
        castShadow
        geometry={chassisGeometry}
        position={[chassis.position[0], chassis.position[1], 0]}
      >
        <meshStandardMaterial color={DEEP} roughness={0.6} />
      </mesh>
      <Puffs
        lift={70}
        position={[chassis.position[0] - chassis.width / 2, chassis.position[1], 30]}
        push={isDriving(seconds) ? -420 : -170}
        seconds={seconds}
        size={34}
      />
      <EndMark seconds={seconds} />
      <Cab seconds={seconds} />
      {WHEELS.map((x) => (
        <Wheel key={x} roll={roll} x={x} />
      ))}
    </OnPlanet>
  );
}
