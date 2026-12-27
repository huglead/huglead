import type { ReactNode } from "react";
import { PLANET, RADIANS } from "./stage";

const CENTRE = PLANET.y - PLANET.radius;
const HORIZON = 62;

export function wrap(angle: number): number {
  return ((((angle + 180) % 360) + 360) % 360) - 180;
}

interface OnPlanetProps {
  children: ReactNode;
  /** Degrees to the right of the words. */
  right: number;
}

/** Children use the coordinates of the spot under the words, and are swung round the planet. */
export function OnPlanet({ children, right }: Readonly<OnPlanetProps>) {
  const angle = wrap(right);

  return (
    <group
      position={[PLANET.x, CENTRE, 0]}
      rotation={[0, 0, -angle * RADIANS]}
      visible={Math.abs(angle) < HORIZON}
    >
      <group position={[-PLANET.x, -CENTRE, 0]}>{children}</group>
    </group>
  );
}

export function groundDrop(x: number): number {
  return PLANET.radius - Math.sqrt(PLANET.radius ** 2 - (x - PLANET.x) ** 2);
}
