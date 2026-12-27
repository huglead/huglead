import { useMemo } from "react";
import { Vector2, Vector3 } from "three";
import { ease, lerp, progress, springAt } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { useSeconds } from "../../kit/useSeconds";
import { ID, QUESTION } from "./cast";
import { badgeShader, linear, poolShader } from "./lighting";
import { cameraAt, foundAt, lightLeft, poolAt, questionScale, time } from "./timeline";
import { TINT } from "./tint";

/** The light lies in front of every bubble while it sweeps. */
const FRONT = 3.4;
const SOURCE = new Vector2(3, -13);

function frontPool(seconds: number) {
  const camera = cameraAt(seconds);
  const { radius, x, y } = poolAt(seconds);
  const share = (camera.z - FRONT) / camera.z;
  return {
    radius: radius * share,
    x: lerp(camera.x, x, share),
    y: lerp(camera.y, y, share),
  };
}

function Pool() {
  const seconds = useSeconds();
  const { radius, x, y } = frontPool(seconds);
  const material = useMemo(
    () => ({
      ...poolShader,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      uniforms: {
        uPool: { value: new Vector3() },
        uSource: { value: SOURCE },
        uStrength: { value: 0 },
      },
    }),
    [],
  );
  const strength = 1 - progress(seconds, { at: time.found - 0.25, duration: 0.6 });

  if (seconds < time.sweep || strength === 0) {
    return null;
  }

  return (
    <mesh position={[0, 0, FRONT]} renderOrder={10}>
      <planeGeometry args={[50, 40]} />
      <shaderMaterial
        args={[material]}
        uniforms-uPool-value={new Vector3(x, y, radius)}
        uniforms-uStrength-value={strength}
      />
    </mesh>
  );
}

const BADGE = { radius: 0.42, x: -2.46, y: 0.98, z: 0.36 };

/** The logo in the light becomes the badge on the question that it found. */
function Badge() {
  const seconds = useSeconds();
  const texture = useCardTexture(ID, "logo");
  const material = useMemo(
    () => ({
      ...badgeShader,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      uniforms: {
        tLogo: { value: texture },
        uAlpha: { value: 0 },
        uColor: { value: linear(TINT.huglead) },
        uSolid: { value: 0 },
      },
    }),
    [texture],
  );
  const left = lightLeft(seconds);

  if (seconds < time.sweep || left === 0) {
    return null;
  }

  const pool = frontPool(seconds);
  const landed = foundAt(seconds);
  const grown = questionScale(seconds);
  const [centreX, centreY, centreZ] = QUESTION.centre;
  const [tipX, tipY] = QUESTION.tail.tip;
  const corner = {
    x: centreX + tipX + (BADGE.x - tipX) * grown,
    y: centreY + tipY + (BADGE.y - tipY) * grown,
  };
  const pop = 1 + 0.25 * (springAt(seconds, time.found + 0.1, "physical") - 1) * landed;
  const size = lerp(pool.radius * 0.72, BADGE.radius * grown * pop, landed);

  return (
    <mesh
      position={[
        lerp(pool.x, corner.x, landed),
        lerp(pool.y, corner.y, landed),
        lerp(FRONT, centreZ + BADGE.z, landed),
      ]}
      renderOrder={11}
      scale={size * lerp(0.6, 1, left)}
    >
      <planeGeometry args={[2.4, 2.4]} />
      <shaderMaterial
        args={[material]}
        uniforms-uAlpha-value={left}
        uniforms-uSolid-value={progress(seconds, {
          at: time.found - 0.2,
          duration: 0.4,
          easing: ease.travel,
        })}
      />
    </mesh>
  );
}

/** Huglead's light: it crosses the street, and stops at the one who asks. */
export function Signal() {
  return (
    <>
      <Pool />
      <Badge />
    </>
  );
}
