import { useMemo } from "react";
import { BufferAttribute, Color, PlaneGeometry } from "three";
import { ease, lerp, pressAt, progress, springAt } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { clamp } from "./clamp";
import { COPY_SIZE, NOISE_COUNT } from "./Faces";
import { OnPlanet } from "./OnPlanet";
import * as parts from "./parts";
import { slab } from "./shapes";
import { BOARD, COPY, placeRect, PLANET, RADIANS, VIDEO_ID } from "./stage";
import { COPY_AT, DESK_ANGLE, planetAt, STOP_AT, WRITE_AT } from "./timeline";

const FACE_Z = -190;
const SLATS = Array.from({ length: 16 }, (_, index) => index);
const face = placeRect(BOARD, FACE_Z);
const frameGeometry = slab(face.width + 46, face.height + 46, 36, 34);
const LEGS = [-0.36, 0.36];
const FIRST = DESK_ANGLE + 51;
const PITCH = (326 - FIRST) / (NOISE_COUNT - 1);
const NAVY = new Color("#1d3a78");
const GOLD = new Color("#e8b400");

function Frame({ glow = 0 }: Readonly<{ glow?: number }>) {
  const [x, y] = face.position;
  const bottom = y - face.height / 2;
  const legs = bottom - PLANET.y + 60;
  const color = useMemo(() => NAVY.clone().lerp(GOLD, glow), [glow]);

  return (
    <>
      <mesh castShadow geometry={frameGeometry} position={[x, y, FACE_Z - 34]} receiveShadow>
        <meshStandardMaterial
          color={color}
          emissive="#ffc400"
          emissiveIntensity={glow * 0.2}
          roughness={0.5}
        />
      </mesh>
      {LEGS.map((side) => (
        <mesh
          castShadow
          geometry={parts.box}
          key={side}
          position={[x + side * face.width, bottom - legs / 2 + 20, FACE_Z - 44]}
          scale={[30, legs, 26]}
        >
          <meshStandardMaterial color="#1d3a78" roughness={0.6} />
        </mesh>
      ))}
    </>
  );
}

function NoiseBoard({ index }: Readonly<{ index: number }>) {
  const texture = useCardTexture(VIDEO_ID, `noise-${index}`);

  return (
    <>
      <Frame />
      <mesh position={face.position} receiveShadow>
        <planeGeometry args={[face.width, face.height]} />
        <meshBasicMaterial color="#eef1f7" map={texture} />
      </mesh>
    </>
  );
}

const SLAT_WIDTH = face.width / SLATS.length;
const INRADIUS = SLAT_WIDTH / (2 * Math.sqrt(3));
const slatGeometries = SLATS.map((slat) => {
  const geometry = new PlaneGeometry(SLAT_WIDTH + 0.3, face.height);
  const [from, to] = [slat / SLATS.length, (slat + 1) / SLATS.length];
  geometry.setAttribute(
    "uv",
    new BufferAttribute(new Float32Array([from, 1, to, 1, from, 0, to, 0]), 2),
  );
  return geometry;
});

/** The prisms carry small text, so their light is worked out here instead of by the lamps. */
function shade(turn: number): Color {
  const light = clamp(0.5 + 0.5 * Math.cos((turn + 14) * RADIANS));
  return new Color().setScalar(lerp(0.32, 1, light));
}

function RachelBoard({ seconds }: Readonly<{ seconds: number }>) {
  const ask = useCardTexture(VIDEO_ID, "ask");
  const message = useCardTexture(VIDEO_ID, "message");
  const [x, y] = face.position;
  const glow = seconds > WRITE_AT + 8 ? 0 : springAt(seconds, STOP_AT - 0.05, "panel");

  return (
    <>
      <Frame glow={glow} />
      <mesh position={[x, y, FACE_Z - 15]}>
        <planeGeometry args={[face.width, face.height]} />
        <meshBasicMaterial color="#c3d2ec" />
      </mesh>
      {SLATS.map((slat) => {
        const turn = progress(seconds, {
          at: WRITE_AT + (SLATS.length - 1 - slat) * 0.034,
          duration: 0.55,
          easing: ease.camera,
        });
        const isWritten = seconds > COPY_AT + 4;
        const angle = isWritten ? 0 : -120 * turn;

        return (
          <group
            key={slat}
            position={[x + (slat + 0.5 - SLATS.length / 2) * SLAT_WIDTH, y, FACE_Z - INRADIUS + 2]}
            rotation={[0, angle * RADIANS, 0]}
          >
            {[ask, message, null].map((map, side) => (
              <group key={side} rotation={[0, side * 120 * RADIANS, 0]}>
                <mesh geometry={slatGeometries[slat]} position={[0, 0, INRADIUS]} receiveShadow>
                  {map === null ? (
                    <meshStandardMaterial color="#1656f0" roughness={0.5} />
                  ) : (
                    <meshBasicMaterial color={shade(angle + side * 120)} map={map} />
                  )}
                </mesh>
              </group>
            ))}
          </group>
        );
      })}
      <CopyKey seconds={seconds} />
    </>
  );
}

const KEY_DEPTH = 46;
const key = placeRect(
  {
    ...COPY_SIZE,
    x: COPY.x - COPY_SIZE.width / 2,
    y: COPY.y - COPY_SIZE.height / 2,
  },
  FACE_Z + KEY_DEPTH,
);
const keyGeometry = slab(key.width - 4, key.height - 4, KEY_DEPTH, 32);

function CopyKey({ seconds }: Readonly<{ seconds: number }>) {
  const idle = useCardTexture(VIDEO_ID, "copy");
  const done = useCardTexture(VIDEO_ID, "copied");
  const isCopied = seconds > COPY_AT + 0.04;
  const out = springAt(seconds, WRITE_AT + 0.75, "panel");
  const push = clamp(pressAt(seconds, COPY_AT)) * 0.72 + (isCopied ? 0.2 : 0);
  const [x, y, z] = key.position;

  if (seconds < WRITE_AT || seconds > COPY_AT + 4) {
    return null;
  }

  return (
    <group position={[x, y, lerp(FACE_Z - KEY_DEPTH - 6, z, out) - push * KEY_DEPTH]}>
      <mesh castShadow geometry={keyGeometry} position={[0, 0, -KEY_DEPTH / 2]}>
        <meshStandardMaterial color={isCopied ? "#9fdcb9" : "#0f43c4"} roughness={0.45} />
      </mesh>
      <mesh position={[0, 0, 1]}>
        <planeGeometry args={[key.width, key.height]} />
        <meshBasicMaterial map={isCopied ? done : idle} toneMapped={false} transparent />
      </mesh>
    </group>
  );
}

export function Boards({ seconds }: Readonly<{ seconds: number }>) {
  const planet = planetAt(seconds);

  return (
    <>
      {Array.from({ length: NOISE_COUNT }, (_, index) => (
        <OnPlanet key={index} right={FIRST + index * PITCH - planet}>
          <NoiseBoard index={index} />
        </OnPlanet>
      ))}
      <OnPlanet right={-planet}>
        <RachelBoard seconds={seconds} />
      </OnPlanet>
    </>
  );
}
