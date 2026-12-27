import { CatmullRomCurve3, Vector3 } from "three";
import { lerp } from "../../kit/math/motion";

type Point = readonly [x: number, y: number, z: number];

export type Path = readonly Vector3[];

export function pointAt(path: Path, share: number): Vector3 {
  const place = Math.min(1, Math.max(0, share)) * (path.length - 1);
  const before = Math.floor(place);
  const from = path[before] ?? new Vector3();
  const to = path[before + 1] ?? from;
  return new Vector3().lerpVectors(from, to, place - before);
}

export function headingAt(path: Path, share: number): Vector3 {
  return pointAt(path, share + 0.004)
    .sub(pointAt(path, share - 0.004))
    .normalize();
}

function evenly(path: Path, count: number): Path {
  const lengths = [0];

  for (let index = 1; index < path.length; index += 1) {
    const step = path[index]?.distanceTo(path[index - 1] ?? new Vector3()) ?? 0;
    lengths.push((lengths[index - 1] ?? 0) + step);
  }

  const total = lengths.at(-1) ?? 0;
  let segment = 0;

  return Array.from({ length: count }, (_, index) => {
    const target = (index / (count - 1)) * total;

    while (segment < path.length - 2 && (lengths[segment + 1] ?? 0) < target) {
      segment += 1;
    }

    const start = lengths[segment] ?? 0;
    const span = (lengths[segment + 1] ?? start) - start;
    return pointAt(
      path,
      (segment + (span === 0 ? 0 : (target - start) / span)) / (path.length - 1),
    );
  });
}

export function smoothPath(points: readonly Point[], count: number): Path {
  const curve = new CatmullRomCurve3(points.map((point) => new Vector3(...point)));
  return evenly(curve.getPoints(points.length * 24), count);
}

export function streetPath(corners: readonly Vector3[], radius: number, count: number): Path {
  const middle = new Vector3().lerpVectors(
    corners.at(-1) ?? new Vector3(),
    corners[0] ?? new Vector3(),
    0.5,
  );
  const rounded = corners.flatMap((corner, index) => {
    const before = corners.at(index - 1) ?? corner;
    const after = corners[(index + 1) % corners.length] ?? corner;
    const from = before.clone().sub(corner).setLength(radius).add(corner);
    const to = after.clone().sub(corner).setLength(radius).add(corner);

    return Array.from({ length: 9 }, (_, step) => {
      const amount = step / 8;
      return new Vector3(
        ...(["x", "y", "z"] as const).map((axis) =>
          lerp(
            lerp(from[axis], corner[axis], amount),
            lerp(corner[axis], to[axis], amount),
            amount,
          ),
        ),
      );
    });
  });

  return evenly([middle, ...rounded, middle.clone()], count);
}
