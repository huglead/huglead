import { BufferAttribute, BufferGeometry, Vector3 } from "three";

export interface Point {
  x: number;
  y: number;
}

export interface Crease {
  normal: Point;
  through: Point;
}

interface BendOptions {
  angle: number;
  radius: number;
}

export function creaseAt(through: Point, heading: number, side: -1 | 1 = 1): Crease {
  return {
    normal: { x: -Math.sin(heading) * side, y: Math.cos(heading) * side },
    through,
  };
}

function distanceTo({ normal, through }: Crease, { x, y }: Point): number {
  return (x - through.x) * normal.x + (y - through.y) * normal.y;
}

export function bend(point: Vector3, crease: Crease, { angle, radius }: BendOptions): void {
  const distance = distanceTo(crease, point);

  if (distance <= 0 || angle === 0) {
    return;
  }

  const side = Math.sign(angle);
  const turn = Math.abs(angle);
  const layer = point.z * side;
  const phi = Math.min(distance / radius, turn);
  const straight = Math.max(0, distance - radius * turn);
  const along = (radius - layer) * Math.sin(phi) + straight * Math.cos(phi);

  point.x += crease.normal.x * (along - distance);
  point.y += crease.normal.y * (along - distance);
  point.z = side * (radius - (radius - layer) * Math.cos(phi) + straight * Math.sin(phi));
}

type Polygon = readonly Point[];

function splitPolygon(polygon: Polygon, crease: Crease): Polygon[] {
  const sides = polygon.map((point) => distanceTo(crease, point));

  if (sides.every((side) => side >= -1e-6) || sides.every((side) => side <= 1e-6)) {
    return [polygon];
  }

  const above: Point[] = [];
  const below: Point[] = [];

  for (const [index, point] of polygon.entries()) {
    const next = polygon[(index + 1) % polygon.length] ?? point;
    const here = sides[index] ?? 0;
    const there = sides[(index + 1) % polygon.length] ?? 0;

    if (here >= -1e-6) {
      above.push(point);
    }

    if (here <= 1e-6) {
      below.push(point);
    }

    if ((here > 1e-6 && there < -1e-6) || (here < -1e-6 && there > 1e-6)) {
      const share = here / (here - there);
      const cut = {
        x: point.x + (next.x - point.x) * share,
        y: point.y + (next.y - point.y) * share,
      };
      above.push(cut);
      below.push(cut);
    }
  }

  return [above, below];
}

export interface Sheet {
  geometry: BufferGeometry;
  points: readonly Point[];
}

interface SheetOptions {
  cell: number;
  creases?: readonly Crease[];
  rulings?: readonly Crease[];
  height: number;
  width: number;
}

const CREASE_RINGS = [-9, -6, -4, -2, 0, 2, 4, 6, 9];
const RULING_RINGS = [
  -168, -147, -126, -105, -84, -63, -42, -21, 21, 42, 63, 84, 105, 126, 147, 168,
];

function shifted({ normal, through }: Crease, distance: number): Crease {
  return {
    normal,
    through: { x: through.x + normal.x * distance, y: through.y + normal.y * distance },
  };
}

function gridCreases(length: number, cell: number, heading: number): Crease[] {
  const steps = Math.max(1, Math.round(length / cell));
  return Array.from({ length: steps - 1 }, (_, index) => {
    const offset = ((index + 1) / steps - 0.5) * length;
    return creaseAt(heading === 0 ? { x: 0, y: offset } : { x: offset, y: 0 }, heading);
  });
}

export function cutSheet(options: SheetOptions): Sheet {
  const { cell, creases = [], height, rulings = [], width } = options;
  const cuts = [
    ...creases.flatMap((crease) => CREASE_RINGS.map((ring) => shifted(crease, ring))),
    ...rulings.flatMap((ruling) => RULING_RINGS.map((ring) => shifted(ruling, ring))),
    ...gridCreases(width, cell, Math.PI / 2),
    ...gridCreases(height, cell, 0),
  ];
  const outline: Polygon = [
    { x: -width / 2, y: -height / 2 },
    { x: width / 2, y: -height / 2 },
    { x: width / 2, y: height / 2 },
    { x: -width / 2, y: height / 2 },
  ];
  const polygons = cuts.reduce<Polygon[]>(
    (pieces, crease) => pieces.flatMap((piece) => splitPolygon(piece, crease)),
    [outline],
  );
  const points: Point[] = [];
  const known = new Map<string, number>();
  const indexOf = (point: Point): number => {
    const key = `${Math.round(point.x * 50)},${Math.round(point.y * 50)}`;
    const found = known.get(key);

    if (found !== undefined) {
      return found;
    }

    known.set(key, points.length);
    points.push(point);
    return points.length - 1;
  };
  const triangles = polygons.flatMap((polygon) => {
    const corners = [...new Set(polygon.map(indexOf))];
    const [first = 0] = corners;
    return corners
      .slice(1, -1)
      .flatMap((corner, index) => [first, corner, corners[index + 2] ?? 0]);
  });
  const geometry = new BufferGeometry();
  geometry.setIndex(triangles);
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(points.flatMap(({ x, y }) => [x, y, 0])), 3),
  );
  geometry.setAttribute(
    "uv",
    new BufferAttribute(
      new Float32Array(points.flatMap(({ x, y }) => [x / width + 0.5, y / height + 0.5])),
      2,
    ),
  );
  geometry.computeVertexNormals();
  return { geometry, points };
}

const scratch = new Vector3();

export function shapeSheet(
  { geometry, points }: Sheet,
  place: (point: Vector3) => void,
  floor = -Infinity,
): void {
  const positions = geometry.getAttribute("position");
  let lowest = Infinity;

  for (const [index, { x, y }] of points.entries()) {
    scratch.set(x, y, 0);
    place(scratch);
    lowest = Math.min(lowest, scratch.z);
    positions.setXYZ(index, scratch.x, scratch.y, scratch.z);
  }

  if (lowest < floor) {
    geometry.translate(0, 0, floor - lowest);
  }

  positions.needsUpdate = true;
  geometry.computeVertexNormals();
}
