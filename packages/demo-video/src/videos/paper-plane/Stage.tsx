import { useThree } from "@react-three/fiber";
import { ThreeCanvas } from "@remotion/three";
import { useLayoutEffect, useMemo, type ReactNode } from "react";
import { useVideoConfig } from "remotion";
import { MathUtils, MeshLambertMaterial, Vector2 } from "three";
import { cameraAt, type CameraShots } from "../../kit/math/camera";
import { loopWave } from "../../kit/math/loop";
import { useDuration, useSeconds } from "../../kit/useSeconds";
import { palette, patchForSun, SUN, type SunUniforms } from "./sunlight";

const EYE = 2600;
const SHADOW_MAP: [number, number] = [4096, 4096];

interface RigProps {
  shots: CameraShots;
}

function Rig({ shots }: Readonly<RigProps>) {
  const seconds = useSeconds();
  const duration = useDuration();
  const camera = useThree((state) => state.camera);

  useLayoutEffect(() => {
    const pose = cameraAt(shots, seconds);
    const breath = loopWave(seconds, duration);
    const elevation = MathUtils.degToRad(pose.tiltX + 0.5 * breath);
    const around = MathUtils.degToRad(
      pose.tiltY + 0.8 * loopWave(seconds, duration, { phase: 0.2 }),
    );
    const eye = EYE / (pose.zoom * (1 + 0.008 * breath));
    const flat = eye * Math.cos(elevation);
    camera.up.set(0, 0, 1);
    camera.position.set(
      pose.x + flat * Math.sin(around),
      pose.y - flat * Math.cos(around),
      eye * Math.sin(elevation),
    );
    camera.lookAt(pose.x, pose.y, 0);
    camera.updateMatrixWorld();
  }, [camera, duration, seconds, shots]);

  return null;
}

function Sun() {
  return (
    <>
      <directionalLight
        castShadow
        color="#fff1d8"
        intensity={3.65}
        position={SUN.direction.clone().multiplyScalar(2700)}
        shadow-bias={0}
        shadow-camera-bottom={SUN.bottom}
        shadow-camera-far={SUN.far}
        shadow-camera-left={SUN.left}
        shadow-camera-near={SUN.near}
        shadow-camera-right={SUN.right}
        shadow-camera-top={SUN.top}
        shadow-mapSize={SHADOW_MAP}
        shadow-normalBias={0}
      />
      <hemisphereLight
        color="#e3e7f6"
        groundColor="#c9a988"
        intensity={1.42}
        position={[0, -0.35, 1]}
      />
    </>
  );
}

function Desk({ sun }: Readonly<{ sun: SunUniforms }>) {
  const material = useMemo(() => {
    const desk = new MeshLambertMaterial({ color: palette.desk });
    patchForSun(desk, sun, {
      bump: 0.03,
      color: "diffuseColor.rgb *= 1.0 + 0.09 * (texture2D(uGrain, vUv * 3.0).a - 0.5);",
      grain: 0.022,
      grainScale: new Vector2(4.4, 4.4),
    });
    return desk;
  }, [sun]);

  return (
    <mesh material={material} receiveShadow>
      <planeGeometry args={[7000, 7000]} />
    </mesh>
  );
}

interface StageProps {
  children: ReactNode;
  shots: CameraShots;
  sun: SunUniforms;
}

export function Stage({ children, shots, sun }: Readonly<StageProps>) {
  const { height, width } = useVideoConfig();
  const fov = 2 * MathUtils.radToDeg(Math.atan(height / 2 / EYE));

  return (
    <ThreeCanvas
      camera={{ far: 6500, fov, near: 700 }}
      flat
      gl={{ alpha: false, antialias: true }}
      height={height}
      shadows="basic"
      width={width}
    >
      <Rig shots={shots} />
      <Sun />
      <Desk sun={sun} />
      {children}
    </ThreeCanvas>
  );
}
