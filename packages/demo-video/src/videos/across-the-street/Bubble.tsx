import { useMemo } from "react";
import { ExtrudeGeometry, PlaneGeometry, Shape, type Texture, Vector2 } from "three";
import { bubbleShader, linear, shadowShader } from "./lighting";
import { TINT } from "./tint";

export interface Tail {
  /** Where the tail leaves the body, from the centre of its edge. */
  at: number;
  side: "bottom" | "left" | "right";
  tip: readonly [x: number, y: number];
}

export interface BubbleBody {
  height: number;
  radius: number;
  tail: Tail;
  width: number;
}

const DEPTH = 0.1;
const BEVEL = 0.07;
const TAIL_HALF = 0.27;

function outline({ height, radius, tail, width }: BubbleBody): Shape {
  const shape = new Shape();
  const x = width / 2 - BEVEL;
  const y = height / 2 - BEVEL;
  const r = Math.min(radius, x, y);
  const { at, side, tip } = tail;
  const [tipX, tipY] = tip;
  shape.moveTo(-x + r, -y);

  if (side === "bottom") {
    shape.lineTo(at - TAIL_HALF, -y);
    shape.quadraticCurveTo(at - TAIL_HALF * 0.3, -y - 0.1, tipX, tipY);
    shape.quadraticCurveTo(at + TAIL_HALF * 0.7, -y - 0.16, at + TAIL_HALF, -y);
  }

  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);

  if (side === "right") {
    shape.lineTo(x, at - TAIL_HALF);
    shape.quadraticCurveTo(x + 0.14, at - TAIL_HALF * 0.9, tipX, tipY);
    shape.quadraticCurveTo(x + 0.08, at + TAIL_HALF * 0.2, x, at + TAIL_HALF);
  }

  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);

  if (side === "left") {
    shape.lineTo(-x, at + TAIL_HALF);
    shape.quadraticCurveTo(-x - 0.08, at + TAIL_HALF * 0.2, tipX, tipY);
    shape.quadraticCurveTo(-x - 0.14, at - TAIL_HALF * 0.9, -x, at - TAIL_HALF);
  }

  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

export interface Picture {
  offset?: readonly [x: number, y: number];
  repeat?: readonly [x: number, y: number];
  texture: Texture;
}

function pictureGeometry(body: BubbleBody, { offset = [0, 0], repeat = [1, 1] }: Picture) {
  const geometry = new PlaneGeometry(body.width, body.height);
  const uv = geometry.getAttribute("uv");

  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, offset[0] + uv.getX(index) * repeat[0], offset[1] + uv.getY(index) * repeat[1]);
  }

  return geometry;
}

const SHADOW_SOFT = 0.75;

interface BubbleProps {
  alpha?: number;
  body: BubbleBody;
  picture: Picture;
  /** Where the tip of the tail points at. */
  position: readonly [x: number, y: number, z: number];
  /** How blue its edge is: Huglead has found it. */
  ring?: number;
  rotation?: number;
  scale: number;
  shade: string;
  shadow?: number;
  tint: string;
  /** 1 when the lit window is to the right, -1 when it is to the left. */
  warm: number;
}

export function Bubble({
  alpha = 1,
  body,
  picture,
  position,
  ring = 0,
  rotation = 0,
  scale,
  shade,
  shadow = 0.42,
  tint,
  warm,
}: Readonly<BubbleProps>) {
  const { height, tail, width } = body;
  const [tipX, tipY] = tail.tip;
  const solid = useMemo(
    () =>
      new ExtrudeGeometry(outline(body), {
        bevelEnabled: true,
        bevelSegments: 5,
        bevelSize: BEVEL,
        bevelThickness: BEVEL,
        curveSegments: 14,
        depth: DEPTH,
      }),
    [body],
  );
  const face = useMemo(() => pictureGeometry(body, picture), [body, picture]);
  const material = useMemo(
    () => ({
      ...bubbleShader,
      transparent: true,
      uniforms: {
        uAlpha: { value: 1 },
        uRing: { value: 0 },
        uRingColor: { value: linear(TINT.huglead) },
        uShade: { value: linear(shade) },
        uSize: { value: new Vector2(width, height) },
        uTint: { value: linear(tint) },
        uWarm: { value: warm },
      },
    }),
    [height, shade, tint, warm, width],
  );
  const cast = useMemo(
    () => ({
      ...shadowShader,
      depthWrite: false,
      transparent: true,
      uniforms: {
        uAlpha: { value: 0 },
        uColor: { value: linear("#0a1838") },
        uHalf: { value: new Vector2(width / 2, height / 2) },
        uSoft: { value: SHADOW_SOFT },
      },
    }),
    [height, width],
  );

  if (scale <= 0.001) {
    return null;
  }

  return (
    <group position={position} rotation={[0, 0, rotation]} scale={scale}>
      <group position={[-tipX, -tipY, 0]}>
        <mesh position={[0.05, -0.24, -0.3]}>
          <planeGeometry args={[width + SHADOW_SOFT * 3, height + SHADOW_SOFT * 3]} />
          <shaderMaterial args={[cast]} uniforms-uAlpha-value={shadow * alpha} />
        </mesh>
        <mesh geometry={solid}>
          <shaderMaterial
            args={[material]}
            uniforms-uAlpha-value={alpha}
            uniforms-uRing-value={ring}
          />
        </mesh>
        <mesh geometry={face} position={[0, 0, DEPTH + BEVEL + 0.004]}>
          <meshBasicMaterial depthWrite={false} map={picture.texture} opacity={alpha} transparent />
        </mesh>
      </group>
    </group>
  );
}
