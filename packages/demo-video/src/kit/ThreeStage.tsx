import { useThree } from "@react-three/fiber";
import { ThreeCanvas } from "@remotion/three";
import { useLayoutEffect, useMemo, type ReactNode } from "react";
import { useVideoConfig } from "remotion";
import { MathUtils, PMREMGenerator } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const CAMERA_DISTANCE = 2000;

interface StudioReflectionsProps {
  intensity: number;
}

function StudioReflections({ intensity }: Readonly<StudioReflectionsProps>) {
  const get = useThree((state) => state.get);

  useLayoutEffect(() => {
    const { gl, scene } = get();
    const generator = new PMREMGenerator(gl);
    const reflections = generator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = reflections.texture;
    scene.environmentIntensity = intensity;

    return () => {
      scene.environment = null;
      reflections.dispose();
      generator.dispose();
    };
  }, [get, intensity]);

  return null;
}

interface StudioLightProps {
  floor: number | null;
  shadow: number;
  shadowMapSize: number;
}

function StudioLight({ floor, shadow, shadowMapSize }: Readonly<StudioLightProps>) {
  const mapSize = useMemo<[number, number]>(() => [shadowMapSize, shadowMapSize], [shadowMapSize]);

  return (
    <>
      <directionalLight
        castShadow
        intensity={2}
        position={[-700, 1300, 1100]}
        shadow-bias={-0.0004}
        shadow-camera-bottom={-1100}
        shadow-camera-far={4500}
        shadow-camera-left={-1300}
        shadow-camera-right={1300}
        shadow-camera-top={1100}
        shadow-mapSize={mapSize}
        shadow-normalBias={2}
        shadow-radius={6}
      />
      {floor === null ? null : (
        <mesh position={[0, floor, 0]} receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[8000, 8000]} />
          <shadowMaterial opacity={shadow} />
        </mesh>
      )}
    </>
  );
}

interface ThreeStageProps {
  children: ReactNode;
  floor?: number | null;
  lit?: boolean;
  reflections?: number;
  shadow?: number;
  shadowMapSize?: number;
}

export function ThreeStage({
  children,
  floor = null,
  lit = true,
  reflections = 0.4,
  shadow = 0.18,
  shadowMapSize = 1024,
}: Readonly<ThreeStageProps>) {
  const { height, width } = useVideoConfig();
  const fov = 2 * MathUtils.radToDeg(Math.atan(height / 2 / CAMERA_DISTANCE));

  return (
    <ThreeCanvas
      camera={{ far: 8000, fov, near: 10, position: [0, 0, CAMERA_DISTANCE] }}
      flat
      gl={{ alpha: true, antialias: true }}
      height={height}
      shadows={lit ? "percentage" : false}
      width={width}
    >
      {lit ? (
        <>
          <StudioReflections intensity={reflections} />
          <StudioLight floor={floor} shadow={shadow} shadowMapSize={shadowMapSize} />
        </>
      ) : null}
      {children}
    </ThreeCanvas>
  );
}
