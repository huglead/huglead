import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useState } from "react";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  Scene,
  type Texture,
  type Vector3Tuple,
} from "three";
import { lerp } from "../../kit/math/motion";

const TUBE = 92;
const BEND = 158;
const STRETCH = 1.08;
const ALONG = 260;
const AROUND = 40;
export const BALLOON_HEIGHT = 4 * BEND + 2 * TUBE + 148;

type Spine = (share: number) => readonly [x: number, y: number];

const RADIANS = Math.PI / 180;

function dollarSpine(share: number): readonly [number, number] {
  const upper = share < 0.5;
  const angle = upper ? lerp(18, 270, share * 2) : lerp(90, -162, share * 2 - 1);
  const centre = upper ? BEND : -BEND;
  return [Math.cos(angle * RADIANS) * BEND * STRETCH, centre + Math.sin(angle * RADIANS) * BEND];
}

const topNub: Spine = (share) => [0, lerp(2 * BEND - 10, 2 * BEND + TUBE + 74, share)];
const bottomNub: Spine = (share) => [0, -lerp(2 * BEND - 10, 2 * BEND + TUBE + 74, share)];

function roundedEnd(distance: number, radius: number): number {
  const inside = 1 - Math.min(1, distance / radius);
  return Math.sqrt(Math.max(0.0004, 1 - inside * inside));
}

interface FoilOptions {
  air: number;
  along: number;
  radius: number;
  spine: Spine;
}

function foil({ air, along, radius, spine }: Readonly<FoilOptions>): BufferGeometry {
  const centres = Array.from({ length: along + 1 }, (_, index) => spine(index / along));
  const lengths = [0];

  for (let index = 1; index <= along; index += 1) {
    const [x, y] = centres[index] ?? [0, 0];
    const [lastX, lastY] = centres[index - 1] ?? [0, 0];
    lengths.push((lengths[index - 1] ?? 0) + Math.hypot(x - lastX, y - lastY));
  }

  const total = lengths.at(-1) ?? 1;
  const places = new Float32Array((along + 1) * AROUND * 3);
  const faces: number[] = [];

  for (let index = 0; index <= along; index += 1) {
    const [x, y] = centres[index] ?? [0, 0];
    const [nextX, nextY] = centres[Math.min(along, index + 1)] ?? [0, 0];
    const [lastX, lastY] = centres[Math.max(0, index - 1)] ?? [0, 0];
    const span = Math.hypot(nextX - lastX, nextY - lastY);
    const sideX = -(nextY - lastY) / span;
    const sideY = (nextX - lastX) / span;
    const travelled = lengths[index] ?? 0;
    const size = radius * roundedEnd(travelled, radius) * roundedEnd(total - travelled, radius);

    for (let step = 0; step < AROUND; step += 1) {
      const angle = (step / AROUND) * 2 * Math.PI;
      const inPlane = Math.cos(angle);
      const seam = Math.abs(inPlane);
      const wave = travelled / 15 + (inPlane > 0 ? 0 : 1.7) + Math.sin(travelled / 47) * 1.4;
      const crease = 1 - Math.abs(Math.sin(wave));
      const slack = Math.sin(travelled / 31 + angle * 2) * Math.sin(travelled / 83 + angle);
      const pinch = 1 - lerp(0.2, 0.09, air) * crease * seam ** 3 - (1 - air) * 0.12 * slack;
      const lip = 0.075 * seam ** 60;
      const wide = size * lerp(1.16, 1, air) * (pinch + lip);
      const deep = size * lerp(0.1, 0.86, air) * pinch * (1 + (1 - air) * 0.8 * slack);
      const target = (index * AROUND + step) * 3;
      places[target] = x + sideX * wide * inPlane;
      places[target + 1] = y + sideY * wide * inPlane;
      places[target + 2] = deep * Math.sin(angle);

      if (index < along) {
        const here = index * AROUND + step;
        const beside = index * AROUND + ((step + 1) % AROUND);
        faces.push(here, beside, here + AROUND, beside, beside + AROUND, here + AROUND);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(places, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

const softboxes: readonly {
  color: string;
  place: Vector3Tuple;
  power: number;
  size: Vector3Tuple;
}[] = [
  { color: "#ffffff", place: [-9, 9, 7], power: 7, size: [8, 0.2, 5] },
  { color: "#ffffff", place: [10, 3, 6], power: 4, size: [0.2, 9, 2.4] },
  { color: "#ffe9df", place: [-11, -1, 4], power: 3, size: [0.2, 7, 3] },
  { color: "#ffffff", place: [0, -9, 8], power: 1.4, size: [14, 0.2, 5] },
  { color: "#ffffff", place: [2, 2, 14], power: 1.6, size: [3, 5, 0.2] },
];

export function useFoilReflections(): Texture | null {
  const gl = useThree((state) => state.gl);
  const [reflections, setReflections] = useState<Texture | null>(null);

  useLayoutEffect(() => {
    const scene = new Scene();
    scene.background = new Color("#8b93a8");

    for (const { color, place, power, size } of softboxes) {
      const light = new Mesh(
        new BoxGeometry(...size),
        new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }),
      );
      light.position.set(...place);
      light.lookAt(0, 0, 0);
      scene.add(light);
    }

    const generator = new PMREMGenerator(gl);
    const target = generator.fromScene(scene, 0.01);
    setReflections(target.texture);

    return () => {
      target.dispose();
      generator.dispose();
    };
  }, [gl]);

  return reflections;
}

export interface BalloonState {
  air: number;
  position: Vector3Tuple;
  scale: number;
  tilt: number;
  turn: number;
}

interface BalloonProps {
  reflections: Texture | null;
  state: BalloonState;
}

export function Balloon({ reflections, state }: Readonly<BalloonProps>) {
  const { air, position, scale, tilt, turn } = state;
  const parts = useMemo(
    () => [
      foil({ air, along: ALONG, radius: TUBE, spine: dollarSpine }),
      foil({ air, along: 40, radius: TUBE * 0.5, spine: topNub }),
      foil({ air, along: 40, radius: TUBE * 0.5, spine: bottomNub }),
    ],
    [air],
  );

  return (
    <group position={position} rotation={[0, turn, tilt]} scale={scale}>
      {parts.map((geometry) => (
        <mesh castShadow geometry={geometry} key={geometry.uuid} receiveShadow>
          <meshPhysicalMaterial
            clearcoat={0.5}
            clearcoatRoughness={0.12}
            color="#ff5c49"
            envMap={reflections}
            envMapIntensity={1.1}
            metalness={0.72}
            roughness={0.2}
          />
        </mesh>
      ))}
    </group>
  );
}
