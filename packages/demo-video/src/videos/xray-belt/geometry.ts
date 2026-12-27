import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
  type Curve,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SEAM } from "./timeline";

type Point = readonly [x: number, y: number, z: number];
type Absorption = readonly [organic: number, mixed: number, metal: number];

const steel: Absorption = [0, 0.004, 0.062];
const grip: Absorption = [0, 0.05, 0];
const gold: Absorption = [0, 0.003, 0.02];
const wood: Absorption = [0.0035, 0.0052, 0];
const calcium: Absorption = [0.004, 0.0085, 0];
const flesh: Absorption = [0.0105, 0, 0];
const seed: Absorption = [0.028, 0, 0];
const stem: Absorption = [0, 0.018, 0];
const cardboard: Absorption = [0.0042, 0, 0];
const film: Absorption = [0.012, 0, 0];

export const BOX_DEPTH = 240;

function hollow([organic, mixed, metal]: Absorption, share = 1): Absorption {
  return [-organic * share, -mixed * share, -metal * share];
}

function vector([x, y, z]: Point): Vector3 {
  return new Vector3(x, y, z);
}

function corners(attribute: BufferAttribute, triangle: number): [Vector3, Vector3, Vector3] {
  const read = (corner: number): Vector3 =>
    new Vector3().fromArray(attribute.array, (triangle * 3 + corner) * 3);
  return [read(0), read(1), read(2)];
}

function floats(source: BufferGeometry, name: string): BufferAttribute {
  const attribute = source.getAttribute(name);
  return new BufferAttribute(Float32Array.from(attribute.array), 3);
}

function solid(source: BufferGeometry, absorption: Absorption): BufferGeometry {
  const triangles = source.index === null ? source : source.toNonIndexed();
  const positions = floats(triangles, "position");
  const normals = floats(triangles, "normal");
  const faces = positions.count / 3;
  let volume = 0;

  for (let face = 0; face < faces; face += 1) {
    const [a, b, c] = corners(positions, face);
    volume += a.dot(b.cross(c));
  }

  for (let face = 0; face < faces; face += 1) {
    const [a, b, c] = corners(positions, face);
    const directions = corners(normals, face);

    if (volume < 0) {
      c.toArray(positions.array, (face * 3 + 1) * 3);
      b.toArray(positions.array, (face * 3 + 2) * 3);
      directions.splice(1, 2, directions[2], directions[1]);
    }

    const outward = b.sub(a).cross(c.sub(a)).multiplyScalar(Math.sign(volume));

    for (const [corner, direction] of directions.entries()) {
      direction
        .multiplyScalar(direction.dot(outward) < 0 ? -1 : 1)
        .toArray(normals.array, (face * 3 + corner) * 3);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", positions);
  geometry.setAttribute("normal", normals);
  geometry.setAttribute(
    "absorption",
    new BufferAttribute(
      Float32Array.from({ length: positions.count * 3 }, (_, index) => absorption[index % 3] ?? 0),
      3,
    ),
  );
  return geometry;
}

interface SweepOptions {
  radial?: number;
  radius: (along: number) => number;
  steps: number;
}

function sweep(curve: Curve<Vector3>, { radial = 10, radius, steps }: SweepOptions) {
  const { binormals, normals } = curve.computeFrenetFrames(steps, false);
  const points: number[] = [];
  const directions: number[] = [];
  const index: number[] = [];

  for (let step = 0; step <= steps; step += 1) {
    const centre = curve.getPointAt(step / steps);
    const normal = normals[step] ?? new Vector3();
    const binormal = binormals[step] ?? new Vector3();

    for (let side = 0; side < radial; side += 1) {
      const angle = (2 * Math.PI * side) / radial;
      const direction = normal
        .clone()
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(binormal, Math.sin(angle));
      directions.push(...direction.toArray());
      points.push(
        ...centre
          .clone()
          .addScaledVector(direction, radius(step / steps))
          .toArray(),
      );

      if (step < steps) {
        const here = step * radial + side;
        const beside = step * radial + ((side + 1) % radial);
        index.push(here, here + radial, beside, beside, here + radial, beside + radial);
      }
    }
  }

  const last = steps * radial;

  for (let side = 1; side < radial - 1; side += 1) {
    index.push(0, side, side + 1, last, last + side + 1, last + side);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(directions), 3));
  geometry.setIndex(index);
  return geometry;
}

function rod(from: Point, to: Point, radius: number, absorption: Absorption): BufferGeometry {
  const curve = new CatmullRomCurve3([vector(from), vector(to)]);
  return solid(sweep(curve, { radial: 10, radius: () => radius, steps: 2 }), absorption);
}

function wire(points: readonly Point[], radius: number, absorption: Absorption, steps = 40) {
  const curve = new CatmullRomCurve3(points.map(vector), false, "centripetal");
  return solid(sweep(curve, { radial: 12, radius: () => radius, steps }), absorption);
}

function ball([x, y, z]: Point, [width, height, depth]: Point, absorption: Absorption) {
  const sphere = new SphereGeometry(1, 28, 18).scale(width, height, depth).translate(x, y, z);
  return solid(sphere, absorption);
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  return mergeGeometries(parts);
}

function between(from: number, to: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => from + ((to - from) * index) / (count - 1));
}

const BASKET = { bottom: [172, 96], height: 236, top: [232, 140] } as const;

function basketCorner(level: number): readonly [x: number, z: number] {
  const [bottomX, bottomZ] = BASKET.bottom;
  const [topX, topZ] = BASKET.top;
  return [bottomX + (topX - bottomX) * level, bottomZ + (topZ - bottomZ) * level];
}

function basketRing(level: number, radius: number): BufferGeometry[] {
  const [x, z] = basketCorner(level);
  const y = (level - 0.5) * BASKET.height;
  const around: Point[] = [
    [-x, y, -z],
    [x, y, -z],
    [x, y, z],
    [-x, y, z],
  ];
  return around.flatMap((point, index) => [
    rod(point, around[(index + 1) % 4] ?? point, radius, steel),
    ball(point, [radius, radius, radius], steel),
  ]);
}

function buildBasket(): BufferGeometry {
  const [bottomX, bottomZ] = basketCorner(0);
  const [topX, topZ] = basketCorner(1);
  const low = -0.5 * BASKET.height;
  const high = 0.5 * BASKET.height;
  const long = between(-1, 1, 7).flatMap((share) =>
    [-1, 1].map((side) =>
      rod(
        [share * bottomX, low, side * bottomZ],
        [share * topX, high, side * topZ],
        Math.abs(share) === 1 ? 8 : 6,
        steel,
      ),
    ),
  );
  const short = [-0.34, 0.34].flatMap((share) =>
    [-1, 1].map((side) =>
      rod([side * bottomX, low, share * bottomZ], [side * topX, high, share * topZ], 6, steel),
    ),
  );
  const base = between(-0.66, 0.66, 5).map((share) =>
    rod([share * bottomX, low, -bottomZ], [share * bottomX, low, bottomZ], 5, steel),
  );
  const handles = [-1, 1].flatMap((side) => [
    wire(
      [
        [-topX * 0.72, high, side * topZ],
        [-topX * 0.66, high + 70, side * topZ * 0.86],
        [-topX * 0.42, high + 142, side * topZ * 0.62],
        [0, high + 168, side * topZ * 0.5],
        [topX * 0.42, high + 142, side * topZ * 0.62],
        [topX * 0.66, high + 70, side * topZ * 0.86],
        [topX * 0.72, high, side * topZ],
      ],
      10,
      steel,
    ),
    solid(
      sweep(
        new CatmullRomCurve3([
          new Vector3(-78, high + 158, side * topZ * 0.535),
          new Vector3(0, high + 168, side * topZ * 0.5),
          new Vector3(78, high + 158, side * topZ * 0.535),
        ]),
        {
          radial: 16,
          radius: (along) => 18.5 * Math.max(0.02, 1 - Math.abs(2 * along - 1) ** 14) ** 0.5,
          steps: 60,
        },
      ),
      grip,
    ),
  ]);

  return merged([
    ...basketRing(0, 8),
    ...basketRing(0.36, 6),
    ...basketRing(0.7, 6),
    ...basketRing(1, 13),
    ...long,
    ...short,
    ...base,
    ...handles,
  ]).translate(0, -62, 0);
}

type Profile = readonly (readonly [radius: number, y: number])[];

function turned(profile: Profile, absorption: Absorption): BufferGeometry {
  const [first] = profile;
  const outline = [...profile, ...(first === undefined ? [] : [first])];
  const points = outline.map(([radius, y]) => new Vector2(Math.max(radius, 0.01), y));
  return solid(new LatheGeometry(points, 56), absorption);
}

function buildTrophy(): BufferGeometry {
  const bowl: Profile = [
    [0, -18],
    [26, -14],
    [62, 8],
    [92, 56],
    [108, 118],
    [114, 196],
    [122, 202],
    [122, 212],
    [104, 212],
    [98, 122],
    [82, 66],
    [54, 24],
    [22, 6],
    [0, 3],
  ];
  const foot: Profile = [
    [0, -14],
    [16, -14],
    [13, -44],
    [28, -60],
    [13, -76],
    [16, -112],
    [58, -138],
    [58, -150],
    [0, -150],
  ];
  const handles = [-1, 1].map((side) =>
    wire(
      [
        [side * 110, 176, 0],
        [side * 156, 184, 0],
        [side * 184, 146, 0],
        [side * 172, 92, 0],
        [side * 132, 50, 0],
        [side * 80, 34, 0],
      ],
      11,
      steel,
    ),
  );
  const star = new Shape(
    Array.from({ length: 10 }, (_, index) => {
      const angle = Math.PI / 2 + (index * Math.PI) / 5;
      const radius = index % 2 === 0 ? 50 : 21;
      return new Vector2(Math.cos(angle) * radius, Math.sin(angle) * radius + 118);
    }),
  );

  return merged([
    turned(bowl, gold),
    turned(foot, gold),
    ...handles,
    solid(new ExtrudeGeometry(star, { bevelEnabled: false, depth: 26 }).translate(0, 0, 90), steel),
    solid(new BoxGeometry(196, 74, 150).translate(0, -187, 0), wood),
    solid(new BoxGeometry(110, 34, 8).translate(0, -187, 79), [0, 0, 0.05]),
  ]);
}

const BONE = { half: 172, knob: 66, neck: 46, split: 0.76 } as const;

function boneOutline(): Shape {
  const { half, knob, neck, split } = BONE;
  const rise = knob * split;
  const inner = Math.asin((rise - neck) / knob);
  const notch = Math.asin(split);
  const joint = half - knob * Math.cos(inner);
  const waist = neck * 0.84;
  const shape = new Shape();
  shape.moveTo(-joint, neck);
  shape.bezierCurveTo(-joint * 0.4, waist, joint * 0.4, waist, joint, neck);
  shape.absarc(half, rise, knob, Math.PI + inner, -notch, true);
  shape.absarc(half, -rise, knob, notch, -Math.PI - inner, true);
  shape.bezierCurveTo(joint * 0.4, -waist, -joint * 0.4, -waist, -joint, -neck);
  shape.absarc(-half, -rise, knob, inner, -Math.PI - notch, true);
  shape.absarc(-half, rise, knob, Math.PI + notch, -inner, true);
  return shape;
}

function buildBone(): BufferGeometry {
  const bevel = 30;
  const outer = new ExtrudeGeometry(boneOutline(), {
    bevelOffset: -bevel,
    bevelSegments: 12,
    bevelSize: bevel,
    bevelThickness: 40,
    curveSegments: 30,
    depth: 16,
  }).translate(0, 0, -8);
  const marrow = new CatmullRomCurve3([new Vector3(-168, 0, 0), new Vector3(168, 0, 0)]);
  const cavity = sweep(marrow, {
    radial: 24,
    radius: (along) => 29 * Math.max(0, 1 - Math.abs(2 * along - 1) ** 5) ** 0.5 + 0.2,
    steps: 60,
  });
  const pores = [-1, 1].flatMap((side) =>
    [-1, 1].flatMap((end) => [
      ball([side * 176, end * 52, 0], [40, 38, 30], hollow(calcium, 0.35)),
    ]),
  );

  return merged([solid(outer, calcium), solid(cavity, hollow(calcium, 0.85)), ...pores]);
}

function buildChilli(): BufferGeometry {
  const body = new CatmullRomCurve3([
    new Vector3(-190, 96, 0),
    new Vector3(-150, 30, 0),
    new Vector3(-84, -34, 0),
    new Vector3(6, -72, 0),
    new Vector3(108, -66, 0),
    new Vector3(196, -14, 0),
    new Vector3(252, 74, 0),
  ]);
  const girth = (along: number): number =>
    80 * Math.sqrt(Math.min(1, along * 9 + 0.03)) * (1 - along) ** 0.62 + 0.8;
  const cap = new CatmullRomCurve3([
    new Vector3(-222, 146, 0),
    new Vector3(-196, 104, 0),
    new Vector3(-158, 44, 0),
  ]);
  const stalk: Point[] = [
    [-210, 126, 0],
    [-226, 162, 0],
    [-222, 200, 0],
    [-196, 226, 0],
  ];
  const seeds = between(0.12, 0.6, 11).map((along, index) => {
    const [x, y] = body.getPointAt(along).toArray();
    const side = index % 2 === 0 ? 1 : -1;
    const away = girth(along) * 0.3;
    return ball([x + side * away * 0.6, y + side * away, side * 12], [9, 6, 5], seed);
  });

  return merged([
    solid(sweep(body, { radial: 32, radius: girth, steps: 110 }), flesh),
    solid(
      sweep(body, {
        radial: 32,
        radius: (along) => Math.max(0.4, girth(along) - 13),
        steps: 110,
      }),
      hollow(flesh, 0.8),
    ),
    ...seeds,
    solid(
      sweep(cap, {
        radial: 24,
        radius: (along) =>
          (11 + 66 * Math.sin((along * Math.PI) / 2) ** 1.4) * Math.sqrt(1.002 - along ** 7),
        steps: 40,
      }),
      [0, 0.0085, 0],
    ),
    wire(stalk, 12, stem, 24),
  ]);
}

export interface ShellSize {
  height: number;
  width: number;
}

function slab(width: number, height: number, depth: number, x: number, y: number, z: number) {
  return new BoxGeometry(width, height, depth).translate(x, y, z);
}

export function buildShell({ height, width }: ShellSize): BufferGeometry {
  const wall = 9;
  const depth = BOX_DEPTH;
  const seam = width > 650 ? SEAM - width / 2 : 0;
  const staples = [-1, 1].flatMap((end) =>
    [seam - 58, seam + 58].map((x) =>
      rod(
        [x - 17, end * (height / 2 - 34), -4],
        [x + 17, end * (height / 2 - 34), -4],
        4,
        [0, 0, 0.12],
      ),
    ),
  );
  const seams = [-1, 1].map((side) => {
    const span = width / 2 - side * seam;
    return solid(
      slab(span - 6, height - 30, 7, seam + (side * span) / 2, 0, -depth + 16),
      cardboard,
    );
  });

  return merged([
    solid(slab(width, height, depth, 0, 0, -depth / 2), cardboard),
    solid(
      slab(width - 2 * wall, height - 2 * wall, depth - 2 * wall, 0, 0, -depth / 2),
      hollow(cardboard),
    ),
    ...seams,
    solid(slab(74, height - 4, 5, seam, 0, -5), film),
    ...staples,
  ]);
}

function buildGlasses(): BufferGeometry {
  const rims = [-1, 1].flatMap((side) => {
    const around = Array.from({ length: 33 }, (_, index): Point => {
      const angle = (index * Math.PI) / 16;
      return [side * 76 + 58 * Math.cos(angle), 50 * Math.sin(angle), 0];
    });
    return [
      wire(around, 7, steel, 64),
      ball([side * 76, 0, 0], [56, 48, 7], film),
      wire(
        [
          [side * 134, 8, 0],
          [side * 146, 10, -20],
          [side * 140, 26, -150],
          [side * 128, 4, -196],
        ],
        6,
        steel,
        24,
      ),
    ];
  });
  const bridge = wire(
    [
      [-19, 8, 0],
      [0, 18, 4],
      [19, 8, 0],
    ],
    6,
    steel,
    10,
  );
  return merged([...rims, bridge]).translate(0, 0, 90);
}

function buildBulb(): BufferGeometry {
  const curve = new CatmullRomCurve3(
    [
      [0, 108],
      [30, 104],
      [60, 82],
      [76, 42],
      [66, 0],
      [44, -34],
      [33, -60],
    ].map(([x = 0, y = 0]) => new Vector3(x, y, 0)),
  );
  const outside = curve.getPoints(40).map(({ x, y }): [number, number] => [Math.max(x, 0), y]);
  const inside = outside
    .map(([x, y]): [number, number] => [x * 0.92, 24 + (y - 24) * 0.94])
    .reverse();
  const glass: Profile = [...outside, ...inside];
  const socket: Profile = [
    [0, -56],
    [36, -56],
    [36, -112],
    [14, -128],
    [0, -128],
  ];
  const threads = [-66, -80, -94, -108].map((y) => ball([0, y, 0], [41, 5, 41], [0, 0.002, 0.006]));
  const filament = wire(
    [
      [-16, -56, 0],
      [-24, 14, 0],
      [-12, 38, 0],
      [0, 16, 0],
      [12, 38, 0],
      [24, 14, 0],
      [16, -56, 0],
    ],
    4,
    steel,
  );
  return merged([turned(glass, film), turned(socket, [0, 0.003, 0.012]), ...threads, filament]);
}

function buildClip(): BufferGeometry {
  const track = new Path();
  track.moveTo(-60, -26);
  track.lineTo(62, -26);
  track.absarc(62, 0, 26, -Math.PI / 2, Math.PI / 2, false);
  track.lineTo(-70, 26);
  track.absarc(-70, 8, 18, Math.PI / 2, (3 * Math.PI) / 2, false);
  track.lineTo(44, -10);
  const points = track.getSpacedPoints(60).map(({ x, y }) => new Vector3(x, y, 0));
  return solid(
    sweep(new CatmullRomCurve3(points), { radial: 10, radius: () => 6, steps: 120 }),
    steel,
  );
}

function buildCoil(): BufferGeometry {
  const points = Array.from({ length: 140 }, (_, index) => {
    const angle = index * 0.42;
    return new Vector3(index * 1.7 - 118, 46 * Math.cos(angle), 46 * Math.sin(angle));
  });
  return solid(
    sweep(new CatmullRomCurve3(points), { radial: 8, radius: () => 7, steps: 260 }),
    steel,
  );
}

export const propBuilders = {
  basket: buildBasket,
  bone: buildBone,
  bulb: buildBulb,
  chilli: buildChilli,
  clip: buildClip,
  coil: buildCoil,
  glasses: buildGlasses,
  trophy: buildTrophy,
};

export type PropName = keyof typeof propBuilders;
