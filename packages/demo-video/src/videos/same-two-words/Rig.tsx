import { useFrame } from "@react-three/fiber";
import { EYE, FRAME } from "./stage";

const NEAR = 60;
const FAR = 9000;

export function Rig() {
  useFrame(({ camera }) => {
    const height = FRAME.height / 2 - EYE.screenY;
    const scale = NEAR / EYE.distance;
    camera.position.set(0, height, EYE.distance);
    camera.rotation.set(0, 0, 0);
    camera.projectionMatrix.makePerspective(
      (-FRAME.width / 2) * scale,
      (FRAME.width / 2) * scale,
      (FRAME.height / 2 - height) * scale,
      (-FRAME.height / 2 - height) * scale,
      NEAR,
      FAR,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  });

  return null;
}
