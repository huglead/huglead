import { ThreeCanvas } from "@remotion/three";
import { useMemo, type ReactNode } from "react";
import { DoubleSide, NoBlending, Vector3, Vector4, type BufferGeometry } from "three";
import { loopWave } from "../../kit/math/loop";
import { ease, progress, springAt } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { useSeconds } from "../../kit/useSeconds";
import { useBakedLight, useBakedMesh } from "./assets";
import { Bubble } from "./Bubble";
import { ID, noise, NOISE_SHEET, QUESTION, REPLY, type Noise } from "./cast";
import { denShader, facadeShader, roomsShader } from "./lighting";
import { replyAt } from "./reply";
import { Signal } from "./Signal";
import {
  cameraAt,
  COLUMNS,
  deskAt,
  DURATION,
  foundAt,
  lampLevels,
  lightLeft,
  poolAt,
  questionScale,
  ROWS,
  SCREEN,
  time,
  type Pose,
} from "./timeline";
import { TINT } from "./tint";

interface StageProps {
  camera: Pose;
  children: ReactNode;
}

/** The camera stays at the origin and never turns, so the houses keep their upright lines. */
function Stage({ camera: { x, y, z }, children }: Readonly<StageProps>) {
  return (
    <ThreeCanvas
      camera={{ far: 60, fov: 30, near: 0.04, position: [0, 0, 0] }}
      flat
      gl={{ alpha: true, antialias: true }}
      height={1080}
      width={1920}
    >
      <group position={[-x, -y, -z]}>{children}</group>
    </ThreeCanvas>
  );
}

const blankLevels = () => Array.from({ length: COLUMNS * ROWS }, () => 0);

function boxOf({ centre, height, width }: typeof QUESTION, scale: number): Vector4 {
  const [x, y] = centre;
  return new Vector4(x, y, (width / 2 - 0.2) * scale, (height / 2 - 0.2) * scale);
}

function House() {
  const seconds = useSeconds();
  const facade = useBakedMesh("facade");
  const rooms = useBakedMesh("rooms");
  const facadeDusk = useBakedLight("facadeDusk");
  const facadeRooms = useBakedLight("facadeRooms");
  const roomsDusk = useBakedLight("roomsDusk");
  const roomsRooms = useBakedLight("roomsRooms");
  const levels = lampLevels(seconds);
  const asked = questionScale(seconds);
  const reply = replyAt(seconds);
  const pool = poolAt(seconds);
  const wall = useMemo(
    () => ({
      ...facadeShader,
      side: DoubleSide,
      uniforms: {
        tDusk: { value: facadeDusk },
        tRooms: { value: facadeRooms },
        uLevels: { value: blankLevels() },
        uPool: { value: new Vector3() },
        uPoolGlow: { value: 0 },
        uQuestion: { value: new Vector4() },
        uQuestionGlow: { value: 0 },
        uReply: { value: new Vector4() },
        uReplyGlow: { value: 0 },
      },
    }),
    [facadeDusk, facadeRooms],
  );
  const inside = useMemo(
    () => ({
      ...roomsShader,
      side: DoubleSide,
      uniforms: {
        tDusk: { value: roomsDusk },
        tRooms: { value: roomsRooms },
        uLevels: { value: blankLevels() },
        uSway: { value: 0 },
      },
    }),
    [roomsDusk, roomsRooms],
  );

  return (
    <>
      <mesh frustumCulled={false} geometry={rooms}>
        <shaderMaterial
          args={[inside]}
          uniforms-uLevels-value={levels}
          uniforms-uSway-value={loopWave(seconds, DURATION, { cycles: 7 })}
        />
      </mesh>
      <mesh frustumCulled={false} geometry={facade}>
        <shaderMaterial
          args={[wall]}
          uniforms-uLevels-value={levels}
          uniforms-uPool-value={new Vector3(pool.x, pool.y, pool.radius)}
          uniforms-uPoolGlow-value={foundAt(seconds) * lightLeft(seconds)}
          uniforms-uQuestion-value={boxOf(QUESTION, asked)}
          uniforms-uQuestionGlow-value={0.75 * Math.min(1, asked)}
          uniforms-uReply-value={boxOf(REPLY, 1)}
          uniforms-uReplyGlow-value={reply?.glow ?? 0}
        />
      </mesh>
    </>
  );
}

type Spot = readonly [number, number, number];

function tipOf(centre: Spot, tip: readonly [number, number]): Spot {
  return [centre[0] + tip[0], centre[1] + tip[1], centre[2]];
}

function NoiseBubble({ body, centre, design, off, on, shade, tilt, tint }: Readonly<Noise>) {
  const seconds = useSeconds();
  const texture = useCardTexture(ID, "noise");
  const picture = useMemo(() => {
    const { columns, rows } = NOISE_SHEET;
    return {
      offset: [
        (design % columns) / columns,
        1 - (Math.floor(design / columns) + 1) / rows,
      ] as const,
      repeat: [1 / columns, 1 / rows] as const,
      texture,
    };
  }, [design, texture]);
  const gone = progress(seconds, { at: off, duration: 0.2, easing: ease.exit });

  return (
    <Bubble
      body={body}
      picture={picture}
      position={tipOf(centre, body.tail.tip)}
      rotation={tilt * springAt(seconds, on, "physical") + 0.22 * gone}
      scale={springAt(seconds, on, "physical") * (1 - gone)}
      shade={shade}
      tint={tint}
      warm={0}
    />
  );
}

function Question() {
  const seconds = useSeconds();
  const texture = useCardTexture(ID, "question");
  const picture = useMemo(() => ({ texture }), [texture]);

  return (
    <Bubble
      body={QUESTION}
      picture={picture}
      position={tipOf(QUESTION.centre, QUESTION.tail.tip)}
      ring={foundAt(seconds) * lightLeft(seconds)}
      scale={questionScale(seconds)}
      shade={TINT.shade}
      tint={TINT.white}
      warm={1}
    />
  );
}

export function Street() {
  const seconds = useSeconds();

  return (
    <Stage camera={cameraAt(seconds)}>
      <House />
      <Question />
      {noise
        .filter(({ on }) => seconds > on && seconds < time.found)
        .map((bubble) => (
          <NoiseBubble key={bubble.id} {...bubble} />
        ))}
      <Signal />
    </Stage>
  );
}

interface DenProps {
  geometry: BufferGeometry;
}

function Den({ geometry }: Readonly<DenProps>) {
  const dusk = useBakedLight("denDusk");
  const lamp = useBakedLight("denLamp");
  const screen = useBakedLight("denScreen");
  const material = useMemo(
    () => ({
      ...denShader,
      side: DoubleSide,
      uniforms: {
        tDusk: { value: dusk },
        tLamp: { value: lamp },
        tScreen: { value: screen },
        uLamp: { value: 1 },
        uScreen: { value: 1 },
      },
    }),
    [dusk, lamp, screen],
  );

  return (
    <>
      {/* Drawn first: it keeps the laptop's screen see-through, so the live page shows. */}
      <mesh position={[SCREEN.x, SCREEN.y, SCREEN.z - 0.002]} renderOrder={-1}>
        <planeGeometry args={[SCREEN.width + 0.006, SCREEN.height + 0.006]} />
        <meshBasicMaterial blending={NoBlending} color="black" opacity={0} />
      </mesh>
      <mesh frustumCulled={false} geometry={geometry}>
        <shaderMaterial args={[material]} />
      </mesh>
    </>
  );
}

function Reply() {
  const pose = replyAt(useSeconds());
  const texture = useCardTexture(ID, "reply");
  const picture = useMemo(() => ({ texture }), [texture]);

  if (pose === null) {
    return null;
  }

  return (
    <Bubble
      alpha={pose.alpha}
      body={REPLY}
      picture={picture}
      position={pose.position}
      rotation={pose.rotation}
      scale={pose.scale}
      shade={TINT.replyShade}
      shadow={0.5}
      tint={TINT.reply}
      warm={-0.4}
    />
  );
}

export function YourRoom() {
  const seconds = useSeconds();
  const desk = deskAt(seconds);
  const den = useBakedMesh("den");

  return (
    <Stage camera={desk ?? cameraAt(seconds)}>
      {desk === null ? null : <Den geometry={den} />}
      <Reply />
    </Stage>
  );
}
