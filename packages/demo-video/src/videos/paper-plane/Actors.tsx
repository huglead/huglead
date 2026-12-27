import { useMemo } from "react";
import {
  CylinderGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  MeshLambertMaterial,
  MeshPhongMaterial,
  Shape,
  Vector2,
  type Material,
} from "three";
import { useCardTexture } from "../../kit/useCardTexture";
import type { CursorPose, PenPose } from "./choreography";
import { palette, patchForSun, type SunUniforms } from "./sunlight";

const BARREL = { from: 118, radius: 50, to: 585 };

function barrelGeometry(): CylinderGeometry {
  const { from, radius, to } = BARREL;
  const geometry = new CylinderGeometry(radius, radius, to - from, 56, 1, true);
  geometry.translate(0, (from + to) / 2, 0);
  const uv = geometry.getAttribute("uv");

  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, uv.getY(index), 1 - uv.getX(index));
  }

  return geometry;
}

function turned(profile: readonly (readonly [radius: number, y: number])[]): LatheGeometry {
  return new LatheGeometry(
    profile.map(([radius, y]) => new Vector2(radius, y)),
    56,
  );
}

function tipGeometry(): ExtrudeGeometry {
  const shape = new Shape();
  shape.moveTo(-15, 0);
  shape.lineTo(13, 13);
  shape.lineTo(17, 66);
  shape.lineTo(-17, 66);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    bevelSegments: 2,
    bevelSize: 3,
    bevelThickness: 3,
    depth: 18,
  });
  geometry.translate(0, 3, -9);
  return geometry;
}

interface HighlighterProps {
  pose: PenPose;
  sun: SunUniforms;
}

function plastic(color: string, emissive: string, sun: SunUniforms, shininess = 70): Material {
  const material = new MeshPhongMaterial({ color, emissive, shininess, specular: "#8c9ab8" });
  patchForSun(material, sun, { grain: 0 });
  return material;
}

export function Highlighter({ pose, sun }: Readonly<HighlighterProps>) {
  const print = useCardTexture("paper-plane", "barrel");
  const parts = useMemo(
    () => ({
      barrel: barrelGeometry(),
      collar: turned([
        [0, 52],
        [20, 52],
        [25, 54],
        [33, 98],
        [33, 104],
        [0, 104],
      ]),
      end: turned([
        [50, 585],
        [48, 596],
        [42, 603],
        [32, 606],
        [0, 607],
      ]),
      shoulder: turned([
        [0, 99],
        [30, 99],
        [38, 100],
        [45, 104],
        [49, 111],
        [50, 119],
      ]),
      tip: tipGeometry(),
    }),
    [],
  );
  const looks = useMemo(() => {
    const barrel = new MeshPhongMaterial({
      emissive: "#0b2b80",
      map: print,
      shininess: 70,
      specular: "#8c9ab8",
    });
    patchForSun(barrel, sun, { grain: 0 });
    return {
      barrel,
      blue: plastic("#1656f0", "#0b2b80", sun),
      navy: plastic("#12234a", "#050b1c", sun),
      yellow: plastic("#ffd21f", "#6b5200", sun, 6),
    };
  }, [print, sun]);

  return (
    <group position={pose.position} quaternion={pose.rotation} visible={pose.isHere}>
      <mesh castShadow geometry={parts.barrel} material={looks.barrel} receiveShadow />
      <mesh castShadow geometry={parts.shoulder} material={looks.blue} receiveShadow />
      <mesh castShadow geometry={parts.end} material={looks.blue} receiveShadow />
      <mesh castShadow geometry={parts.collar} material={looks.navy} receiveShadow />
      <mesh castShadow geometry={parts.tip} material={looks.yellow} receiveShadow />
    </group>
  );
}

function arrowShape(): Shape {
  const shape = new Shape();
  shape.moveTo(0, 0);
  shape.lineTo(68, -30);
  shape.quadraticCurveTo(74, -33, 67, -36);
  shape.lineTo(42, -44);
  shape.lineTo(31, -70);
  shape.quadraticCurveTo(28, -76, 25, -69);
  shape.closePath();
  return shape;
}

const CURSOR_SCALE = 2.05;

interface PaperCursorProps {
  pose: CursorPose;
  sun: SunUniforms;
}

export function PaperCursor({ pose, sun }: Readonly<PaperCursorProps>) {
  const parts = useMemo(
    () => ({
      border: new ExtrudeGeometry(arrowShape(), {
        bevelSegments: 3,
        bevelSize: 5.5,
        bevelThickness: 1,
        depth: 1.5,
      }),
      face: new ExtrudeGeometry(arrowShape(), { bevelEnabled: false, depth: 1 }),
    }),
    [],
  );
  const looks = useMemo(() => {
    const border = new MeshLambertMaterial({ color: "#ffffff" });
    const face = new MeshLambertMaterial({ color: palette.ink });
    patchForSun(border, sun, { grain: 0 });
    patchForSun(face, sun, { grain: 0 });
    return { border, face };
  }, [sun]);
  const scale = CURSOR_SCALE * (1 - 0.1 * pose.press);

  return (
    <group
      position={pose.position}
      rotation={[-0.2 + 0.06 * pose.press, -0.14, pose.sway]}
      scale={scale}
      visible={pose.isHere}
    >
      <mesh castShadow geometry={parts.border} material={looks.border} receiveShadow />
      <mesh geometry={parts.face} material={looks.face} position={[0, 0, 2.2]} receiveShadow />
    </group>
  );
}
