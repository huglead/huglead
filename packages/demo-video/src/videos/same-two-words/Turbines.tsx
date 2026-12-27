import { OnPlanet } from "./OnPlanet";
import * as parts from "./parts";
import { PLANET, RADIANS } from "./stage";
import { planetAt } from "./timeline";

const TURBINES = [
  { angle: -17.5, height: 640 },
  { angle: 17, height: 520 },
  { angle: 112, height: 700 },
  { angle: 178, height: 600 },
  { angle: 243, height: 720 },
  { angle: 310, height: 600 },
];
const BLADES = [0, 120, 240];
/** Thirds of a turn per loop, so the blades join up at the end. */
const THIRDS = 11;

interface TurbinesProps {
  /** From 0 to 1 over the whole loop. */
  breeze: number;
  seconds: number;
}

export function Turbines({ breeze, seconds }: Readonly<TurbinesProps>) {
  const planet = planetAt(seconds);

  return TURBINES.map(({ angle, height }) => (
    <OnPlanet key={angle} right={angle - planet}>
      <group position={[PLANET.x, PLANET.y, -560]}>
        <mesh castShadow position={[0, height / 2, 0]}>
          <cylinderGeometry args={[9, 20, height, 20]} />
          <meshStandardMaterial color="#ffffff" roughness={0.5} />
        </mesh>
        <group position={[0, height, 30]} rotation={[0, 0, -breeze * THIRDS * 120 * RADIANS]}>
          <mesh geometry={parts.ball} scale={24}>
            <meshStandardMaterial color="#ffffff" roughness={0.5} />
          </mesh>
          {BLADES.map((blade) => (
            <group key={blade} rotation={[0, 0, blade * RADIANS]}>
              <mesh castShadow geometry={parts.ball} position={[0, 130, 0]} scale={[17, 130, 5]}>
                <meshStandardMaterial color="#ffffff" roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>
      </group>
    </OnPlanet>
  ));
}
