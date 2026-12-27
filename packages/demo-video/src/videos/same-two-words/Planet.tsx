import { useLayoutEffect, useRef } from "react";
import { random } from "remotion";
import { Color, Object3D, type BufferGeometry, type InstancedMesh, type Material } from "three";
import { lerp } from "../../kit/math/motion";
import { wrap } from "./OnPlanet";
import * as parts from "./parts";
import { PLANET, RADIANS } from "./stage";
import { DESK_ANGLE } from "./timeline";

const CENTRE = PLANET.y - PLANET.radius;
const BACK = -1000;
const RIM = 330;
const DESK = { from: DESK_ANGLE - 25, to: DESK_ANGLE + 25 };
const COUNTRY = { from: DESK.to, to: DESK.from + 360 };
const LANE = { back: -165, front: 165 };

export const colors = {
  desk: "#e4bc9b",
  deskEdge: "#d4a078",
  grass: "#9ecea3",
  grassEdge: "#7ebb8b",
  road: "#5b6b90",
  soil: "#e2d0be",
  soilDeep: "#d8c0a8",
};

interface ArcProps {
  color: string;
  from: number;
  lift?: number;
  to: number;
  z: { back: number; front: number };
}

function Arc({ color, from, lift = 0, to, z }: Readonly<ArcProps>) {
  const depth = z.front - z.back;

  return (
    <mesh position={[0, 0, (z.front + z.back) / 2]} receiveShadow rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry
        args={[
          PLANET.radius + lift,
          PLANET.radius + lift,
          depth,
          Math.ceil(to - from),
          1,
          true,
          Math.PI - to * RADIANS,
          (to - from) * RADIANS,
        ]}
      />
      <meshStandardMaterial color={color} roughness={0.9} />
    </mesh>
  );
}

interface RimProps {
  bottom: number;
  color: string;
  from: number;
  to: number;
  top: number;
}

function Rim({ bottom, color, from, to, top }: Readonly<RimProps>) {
  return (
    <mesh position={[0, 0, RIM]}>
      <ringGeometry
        args={[
          PLANET.radius - bottom,
          PLANET.radius - top,
          Math.ceil(to - from),
          1,
          Math.PI / 2 - to * RADIANS,
          (to - from) * RADIANS,
        ]}
      />
      <meshStandardMaterial color={color} roughness={0.95} />
    </mesh>
  );
}

interface Spot {
  angle: number;
  color: string;
  lift: number;
  scale: [number, number, number];
  spin?: number;
  z: number;
}

interface ScatterProps {
  geometry: BufferGeometry;
  material: Material;
  spots: readonly Spot[];
}

function Scatter({ geometry, material, spots }: Readonly<ScatterProps>) {
  const mesh = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const target = mesh.current;

    if (target === null) {
      return;
    }

    const pose = new Object3D();
    spots.forEach(({ angle, color, lift, scale, spin = 0, z }, index) => {
      const reach = PLANET.radius + lift;
      pose.position.set(Math.sin(angle * RADIANS) * reach, Math.cos(angle * RADIANS) * reach, z);
      pose.rotation.set(0, 0, -angle * RADIANS + spin);
      pose.scale.set(...scale);
      pose.updateMatrix();
      target.setMatrixAt(index, pose.matrix);
      target.setColorAt(index, new Color(color));
    });
    target.instanceMatrix.needsUpdate = true;

    if (target.instanceColor !== null) {
      target.instanceColor.needsUpdate = true;
    }

    target.computeBoundingSphere();
  }, [spots]);

  return (
    <instancedMesh
      args={[geometry, material, spots.length]}
      castShadow
      frustumCulled={false}
      receiveShadow
      ref={mesh}
    />
  );
}

const inCountry = (share: number) => lerp(COUNTRY.from + 1, COUNTRY.to - 1, share);
const pick = (seed: string, from: number, to: number) => lerp(from, to, random(seed));
const GREENS = ["#55ad81", "#6cbb8c", "#469b7a", "#84c697"];
const BLOOMS = ["#eeeeee", "#ee94aa", "#eeeeee", "#93ade7"];
const choose = (from: readonly string[], seed: string) =>
  from[Math.floor(random(seed) * from.length)] ?? "#eeeeee";

const TREES: readonly Spot[] = Array.from({ length: 84 }, (_, index) => {
  const height = pick(`tree-h-${index}`, 190, 430);
  return {
    angle: inCountry((index + random(`tree-a-${index}`)) / 84),
    color: choose(GREENS, `tree-c-${index}`),
    lift: height / 2 + 30,
    scale: [height * 0.24, height, height * 0.24],
    z: pick(`tree-z-${index}`, -880, -430),
  };
});
const TRUNKS: readonly Spot[] = TREES.map((tree) => ({
  ...tree,
  color: "#9e7254",
  lift: 25,
  scale: [12, 70, 12],
}));
const BUSHES: readonly Spot[] = Array.from({ length: 60 }, (_, index) => {
  const size = pick(`bush-s-${index}`, 16, 34);
  return {
    angle: inCountry((index + random(`bush-a-${index}`)) / 60),
    color:
      random(`bush-k-${index}`) > 0.55
        ? choose(BLOOMS, `bush-b-${index}`)
        : choose(GREENS, `bush-c-${index}`),
    lift: size * 0.4,
    scale: [size * 1.2, size, size],
    z: pick(`bush-z-${index}`, 215, 300),
  };
});
const DASHES: readonly Spot[] = Array.from({ length: 84 }, (_, index) => ({
  angle: inCountry((index + 0.5) / 84),
  color: "#eeeeee",
  lift: 2,
  scale: [84, 3, 10],
  z: 128,
}));
const STONES: readonly Spot[] = Array.from({ length: 90 }, (_, index) => {
  const size = pick(`stone-s-${index}`, 14, 40);
  return {
    angle: ((index + random(`stone-a-${index}`)) / 90) * 360,
    color: choose(["#eeeeee", "#cbac8e", "#c29e7f", "#e9dfd4"], `stone-c-${index}`),
    lift: -pick(`stone-l-${index}`, 110, 400),
    scale: [size * 1.4, size, 6],
    spin: random(`stone-r-${index}`) * 3,
    z: RIM,
  };
});

const CLOUDS = Array.from({ length: 20 }, (_, index) => index);
const CLOUD_STEP = 360 / CLOUDS.length;
const PUFFS = [
  [0, 0, 74],
  [-84, -18, 52],
  [86, -14, 58],
  [-150, -34, 32],
  [156, -32, 36],
  [34, 38, 52],
] as const;

interface PlanetProps {
  angle: number;
  /** From 0 to 1 over the whole loop. */
  breeze: number;
}

export function Planet({ angle, breeze }: Readonly<PlanetProps>) {
  const clouds = breeze * CLOUD_STEP * 2;

  return (
    <group position={[PLANET.x, CENTRE, 0]}>
      <group rotation={[0, 0, angle * RADIANS]}>
        <Arc
          color={colors.grass}
          from={COUNTRY.from}
          to={COUNTRY.to}
          z={{ back: BACK, front: RIM }}
        />
        <Arc color={colors.desk} from={DESK.from} to={DESK.to} z={{ back: BACK, front: RIM }} />
        <Arc color={colors.road} from={COUNTRY.from} lift={1.5} to={COUNTRY.to} z={LANE} />
        <Rim bottom={44} color={colors.grassEdge} from={COUNTRY.from} to={COUNTRY.to} top={0} />
        <Rim bottom={70} color={colors.deskEdge} from={DESK.from} to={DESK.to} top={0} />
        <Rim bottom={250} color={colors.soil} from={0} to={360} top={44} />
        <Rim bottom={900} color={colors.soilDeep} from={0} to={360} top={250} />
        <Scatter geometry={parts.cone} material={parts.matte} spots={TREES} />
        <Scatter geometry={parts.trunk} material={parts.matte} spots={TRUNKS} />
        <Scatter geometry={parts.ball} material={parts.matte} spots={BUSHES} />
        <Scatter geometry={parts.box} material={parts.matte} spots={DASHES} />
        <Scatter geometry={parts.ball} material={parts.matte} spots={STONES} />
      </group>
      {CLOUDS.map((cloud) => {
        const turn = wrap(cloud * CLOUD_STEP - clouds + 7);
        const isLow = cloud % 2 === 0;
        return Math.abs(turn) > 40 ? null : (
          <group key={cloud} rotation={[0, 0, -turn * RADIANS]}>
            <group
              position={[0, PLANET.radius + (isLow ? 560 : 760), isLow ? -1150 : -1300]}
              scale={isLow ? 1.1 : 0.8}
            >
              {PUFFS.map(([x, y, size]) => (
                <mesh
                  geometry={parts.ball}
                  key={x}
                  material={parts.cloud}
                  position={[x, y, 0]}
                  scale={size}
                />
              ))}
            </group>
          </group>
        );
      })}
    </group>
  );
}
