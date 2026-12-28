export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Vec4 = readonly [number, number, number, number];

export function clamp(value: number, low = 0, high = 1): number {
  return Math.min(high, Math.max(low, value));
}

export function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export function smoothstep(from: number, to: number, value: number): number {
  const x = clamp((value - from) / (to - from));

  return x * x * (3 - 2 * x);
}

export function mapVec3(value: Vec3, change: (part: number, index: number) => number): Vec3 {
  return [change(value[0], 0), change(value[1], 1), change(value[2], 2)];
}

export function at(values: ArrayLike<number>, index: number): number {
  return values[index] ?? 0;
}

/** How far a fade is, with its easing. One that has ended is through. */
export function progressOf({ effect }: Animation): number {
  return effect?.getComputedTiming().progress ?? 1;
}
