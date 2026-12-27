import { useEffect, useMemo, type ReactNode } from "react";
import { DoubleSide, ShaderMaterial, Vector2, type Texture } from "three";
import { ease, lerp, pressAt, progress } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { groundDrop, OnPlanet } from "./OnPlanet";
import * as parts from "./parts";
import { Puffs } from "./Puffs";
import { slab } from "./shapes";
import { PHONE, placeRect, PLANET, RADIANS, SEND, VIDEO_ID } from "./stage";
import { DESK_ANGLE, PASTE_AT, planetAt, SEND_AT } from "./timeline";

const GLASS_Z = 80;
const PHONE_DEPTH = 46;
const glass = placeRect(PHONE, GLASS_Z);
const bodyGeometry = slab(glass.width + 40, glass.height + 40, PHONE_DEPTH, 84);
const RADIUS = 66;

const vertexShader = `
varying vec2 vSpot;
uniform vec2 uSize;
void main() {
  vSpot = vec2(uv.x, 1.0 - uv.y) * uSize;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const fragmentShader = `
varying vec2 vSpot;
uniform vec2 uSize;
uniform vec2 uFrom;
uniform float uGrow;
uniform float uFlood;
uniform float uRadius;
uniform sampler2D uEmpty;
uniform sampler2D uFilled;
uniform sampler2D uSent;
void main() {
  vec2 at = vec2(vSpot.x / uSize.x, 1.0 - vSpot.y / uSize.y);
  float grown = smoothstep(-1.0, 1.0, vSpot.y - uGrow);
  float flooded = 1.0 - smoothstep(-1.5, 1.5, distance(vSpot, uFrom) - uFlood);
  vec4 chat = mix(texture2D(uEmpty, at), texture2D(uFilled, at), grown);
  chat = mix(chat, texture2D(uSent, at), flooded);
  vec2 corner = abs(vSpot - uSize * 0.5) - uSize * 0.5 + uRadius;
  float edge = length(max(corner, 0.0)) - uRadius;
  gl_FragColor = vec4(chat.rgb, 1.0 - smoothstep(-1.0, 1.0, edge));
  #include <colorspace_fragment>
}`;

interface ScreenLook {
  empty: Texture;
  filled: Texture;
  /** How far the sent colour has spread from the arrow, in pixels. */
  flood: number;
  sent: Texture;
  /** The top edge of the field as it grows, in pixels from the top. */
  top: number;
}

function screenMaterial({ empty, filled, flood, sent, top }: ScreenLook): ShaderMaterial {
  return new ShaderMaterial({
    fragmentShader,
    transparent: true,
    uniforms: {
      uEmpty: { value: empty },
      uFilled: { value: filled },
      uFlood: { value: flood },
      uFrom: { value: new Vector2(SEND.x - PHONE.x, SEND.y - PHONE.y) },
      uGrow: { value: top },
      uRadius: { value: RADIUS },
      uSent: { value: sent },
      uSize: { value: new Vector2(PHONE.width, PHONE.height) },
    },
    vertexShader,
  });
}

function Phone({ seconds }: Readonly<{ seconds: number }>) {
  const empty = useCardTexture(VIDEO_ID, "chat-empty");
  const filled = useCardTexture(VIDEO_ID, "chat-filled");
  const sent = useCardTexture(VIDEO_ID, "chat-sent");
  const grow = progress(seconds, { at: PASTE_AT, duration: 0.32 });
  const flood = progress(seconds, { at: SEND_AT, duration: 0.5, easing: ease.travel }) * 1100 - 4;
  const top = seconds < PASTE_AT ? PHONE.height + 9 : lerp(400, 140, grow);
  // A new material for each look: three keeps reading the first uniforms object it was given.
  const material = useMemo(
    () => screenMaterial({ empty, filled, flood, sent, top }),
    [empty, filled, flood, sent, top],
  );
  const nudge = pressAt(seconds, PASTE_AT) + pressAt(seconds, SEND_AT);
  const [x, y, z] = glass.position;

  useEffect(() => () => material.dispose(), [material]);

  return (
    <group position={[x, y - nudge * 5, 0]}>
      <mesh
        castShadow
        geometry={bodyGeometry}
        position={[0, 0, z - PHONE_DEPTH / 2 - 2]}
        receiveShadow
      >
        <meshStandardMaterial color="#202d4a" roughness={0.3} />
      </mesh>
      <mesh material={material} position={[0, 0, z]}>
        <planeGeometry args={[glass.width, glass.height]} />
      </mesh>
    </group>
  );
}

interface StandingProps {
  children: ReactNode;
  tilt?: number;
  x: number;
  z: number;
}

function Standing({ children, tilt = 0, x, z }: Readonly<StandingProps>) {
  const lean = Math.asin((x - PLANET.x) / PLANET.radius);

  return (
    <group position={[x, PLANET.y - groundDrop(x), z]} rotation={[0, tilt, -lean]}>
      {children}
    </group>
  );
}

const LEAVES = Array.from({ length: 13 }, (_, index) => ({
  bend: 0.25 + (index % 3) * 0.27,
  length: 210 + (index % 4) * 34,
  turn: index * 137.5 * RADIANS,
}));

function Mug({ seconds }: Readonly<{ seconds: number }>) {
  return (
    <Standing x={-790} z={-60}>
      <mesh castShadow position={[0, 120, 0]} receiveShadow>
        <cylinderGeometry args={[128, 112, 240, 48, 1, true]} />
        <meshStandardMaterial color="#ee8464" roughness={0.35} side={DoubleSide} />
      </mesh>
      <mesh position={[0, 212, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[124, 40]} />
        <meshStandardMaterial color="#66422d" roughness={0.3} />
      </mesh>
      <mesh castShadow position={[-140, 124, 0]}>
        <torusGeometry args={[62, 17, 16, 40]} />
        <meshStandardMaterial color="#ee8464" roughness={0.35} />
      </mesh>
      <Puffs every={0.67} life={2} lift={330} position={[0, 220, 0]} seconds={seconds} size={44} />
    </Standing>
  );
}

function Plant() {
  return (
    <Standing x={780} z={-215}>
      <mesh castShadow position={[0, 80, 0]} receiveShadow>
        <cylinderGeometry args={[104, 78, 160, 40]} />
        <meshStandardMaterial color="#eeeeee" roughness={0.5} />
      </mesh>
      {LEAVES.map(({ bend, length, turn }) => (
        <group key={turn} position={[0, 150, 0]} rotation={[0, turn, 0]}>
          <group rotation={[0, 0, bend]}>
            <mesh
              castShadow
              geometry={parts.ball}
              position={[0, length / 2, 0]}
              scale={[30, length / 2, 9]}
            >
              <meshStandardMaterial color={bend > 0.5 ? "#469b7a" : "#6cbb8c"} roughness={0.7} />
            </mesh>
          </group>
        </group>
      ))}
    </Standing>
  );
}

function Pencil() {
  return (
    <Standing tilt={0.16} x={-420} z={235}>
      <group position={[0, 18, 0]} rotation={[0, 0, Math.PI / 2]}>
        <mesh castShadow>
          <cylinderGeometry args={[18, 18, 420, 6]} />
          <meshStandardMaterial color="#1451e0" flatShading roughness={0.5} />
        </mesh>
        <mesh castShadow position={[0, -240, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[18, 60, 6]} />
          <meshStandardMaterial color="#e7ceb3" flatShading roughness={0.7} />
        </mesh>
        <mesh castShadow position={[0, 226, 0]}>
          <cylinderGeometry args={[18, 18, 34, 20]} />
          <meshStandardMaterial color="#ee94aa" roughness={0.8} />
        </mesh>
      </group>
    </Standing>
  );
}

export function Desk({ seconds }: Readonly<{ seconds: number }>) {
  return (
    <OnPlanet right={DESK_ANGLE - planetAt(seconds)}>
      <Mug seconds={seconds} />
      <Plant />
      <Pencil />
      <Phone seconds={seconds} />
    </OnPlanet>
  );
}
