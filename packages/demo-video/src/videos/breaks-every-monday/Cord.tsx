import { useMemo } from "react";
import { BufferAttribute, CatmullRomCurve3, Color, TubeGeometry, Vector3 } from "three";
import { ease, lerp, progress } from "../../kit/math/motion";
import { boardUp, CORD_POINTS, flight, route, tangle } from "./city-plan";
import { props } from "./timeline";

const SEGMENTS = 2200;
const SIDES = 8;
const RADIUS = 10.5;
const messy = new Color("#f0442f");
const clean = new Color("#1656f0");

export interface CordState {
  blue: number;
  from: number;
  points: readonly Vector3[];
  to: number;
}

export const FLIGHT_SECONDS = 1.05;

export function flightShare(seconds: number): number {
  return progress(seconds, {
    at: props.letGo,
    duration: FLIGHT_SECONDS,
    easing: (value) => value ** 1.25,
  });
}

const SMOOTHING = 3;

function smooth(points: readonly Vector3[]): readonly Vector3[] {
  return points.map((_, index) => {
    const reach = Math.min(SMOOTHING, index, points.length - 1 - index);
    const near = points.slice(index - reach, index + reach + 1);
    return near.reduce((sum, other) => sum.add(other), new Vector3()).divideScalar(near.length);
  });
}

export function cordAt(seconds: number): CordState | null {
  const head = flightShare(seconds);
  const gone = progress(seconds, { at: props.cityOut - 0.1, duration: 0.3, easing: ease.travel });

  if (head === 0 || gone === 1) {
    return null;
  }

  const drift = Math.max(0, seconds - props.letGo);
  const points = Array.from({ length: CORD_POINTS }, (_, index) => {
    const share = index / (CORD_POINTS - 1);
    const mess = progress(seconds, {
      at: props.tangle + 0.55 * share,
      duration: 1,
      easing: ease.travel,
    });
    const order = progress(seconds, {
      at: props.untangle + 0.12 * share,
      duration: 0.55,
      easing: ease.panel,
    });
    const air = flight[index]?.clone();
    const knot = tangle[index];
    const street = route[index];

    if (air === undefined || knot === undefined || street === undefined) {
      throw new Error("The cord paths have different lengths.");
    }

    air.y -= 26 * drift + 14 * Math.sin(share * 19 + drift * 2.2) * Math.min(1, drift);
    air.x += 12 * Math.sin(share * 13 + drift * 1.7) * Math.min(1, drift);
    return air
      .lerp(knot, mess)
      .lerp(street, order)
      .addScaledVector(boardUp, 110 * Math.sin(order * Math.PI));
  });

  return {
    blue: progress(seconds, { at: props.untangle + 0.15, duration: 0.7, easing: ease.travel }),
    from: gone,
    points: smooth(points),
    to: head,
  };
}

export function Cord({ blue, from, points, to }: Readonly<CordState>) {
  const geometry = useMemo(() => {
    const shown = points.slice(
      Math.floor(from * (points.length - 2)),
      Math.max(2, Math.ceil(to * points.length)),
    );
    const curve = new CatmullRomCurve3(shown);
    curve.arcLengthDivisions = 4400;
    const tube = new TubeGeometry(curve, SEGMENTS, RADIUS * (1 - from * from), SIDES);
    const colors = new Float32Array((SEGMENTS + 1) * (SIDES + 1) * 3);
    const color = new Color();

    for (let ring = 0; ring <= SEGMENTS; ring += 1) {
      const share = lerp(from, to, ring / SEGMENTS);
      const amount = Math.min(1, Math.max(0, (blue * 1.1 - share) / 0.1));
      color.lerpColors(messy, clean, amount);

      for (let side = 0; side <= SIDES; side += 1) {
        color.toArray(colors, (ring * (SIDES + 1) + side) * 3);
      }
    }

    tube.setAttribute("color", new BufferAttribute(colors, 3));
    return tube;
  }, [blue, from, points, to]);

  return (
    <mesh castShadow geometry={geometry} receiveShadow>
      <meshStandardMaterial roughness={0.35} vertexColors />
    </mesh>
  );
}
