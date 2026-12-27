import { random } from "remotion";
import { lerp } from "../../kit/math/motion";
import * as parts from "./parts";

interface PuffsProps {
  color?: string;
  every?: number;
  life?: number;
  lift: number;
  position: [number, number, number];
  push?: number;
  seconds: number;
  size: number;
}

/** Little balls of steam that rise, grow and vanish. `every` must divide the loop. */
export function Puffs({
  color = "#ffffff",
  every = 0.268,
  life = 0.95,
  lift,
  position,
  push = 0,
  seconds,
  size,
}: Readonly<PuffsProps>) {
  const newest = Math.floor(seconds / every);
  const count = Math.ceil(life / every);

  return (
    <group position={position}>
      {Array.from({ length: count + 1 }, (_, index) => {
        const born = newest - index;
        const age = (seconds - born * every) / life;
        const sway = random(`puff-${((born % 50) + 50) % 50}`) - 0.5;

        return age >= 1 ? null : (
          <mesh
            geometry={parts.ball}
            key={born}
            position={[push * age + sway * 50 * age, lift * age, sway * 30]}
            scale={size * lerp(0.35, 1, Math.min(1, age * 2)) * (1 - age ** 3)}
          >
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={0.35}
              roughness={1}
            />
          </mesh>
        );
      })}
    </group>
  );
}
