import { ExtrudeGeometry, Shape, type BufferGeometry } from "three";

const BEVEL = 5;

function roundedShape(width: number, height: number, radius: number): Shape {
  const x = width / 2 - BEVEL;
  const y = height / 2 - BEVEL;
  const r = Math.max(1, Math.min(radius, x, y));
  const shape = new Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

export function extruded(shape: Shape, depth: number): BufferGeometry {
  const geometry = new ExtrudeGeometry(shape, {
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: BEVEL,
    bevelThickness: BEVEL,
    curveSegments: 10,
    depth: depth - BEVEL * 2,
  });
  geometry.translate(0, 0, BEVEL - depth / 2);
  return geometry;
}

export function slab(width: number, height: number, depth: number, radius: number): BufferGeometry {
  return extruded(roundedShape(width, height, radius), depth);
}

export function outline(points: readonly (readonly [number, number])[], radius: number): Shape {
  const shape = new Shape();
  const count = points.length;

  points.forEach((corner, index) => {
    const before = points[(index + count - 1) % count] ?? corner;
    const after = points[(index + 1) % count] ?? corner;
    const toward = (to: readonly [number, number]) => {
      const length = Math.hypot(to[0] - corner[0], to[1] - corner[1]);
      const share = Math.min(0.5, radius / length);
      return [
        corner[0] + (to[0] - corner[0]) * share,
        corner[1] + (to[1] - corner[1]) * share,
      ] as const;
    };
    const enter = toward(before);
    const leave = toward(after);

    if (index === 0) {
      shape.moveTo(...enter);
    } else {
      shape.lineTo(...enter);
    }

    shape.quadraticCurveTo(...corner, ...leave);
  });
  shape.closePath();
  return shape;
}
