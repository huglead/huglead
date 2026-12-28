import { Easing } from "remotion";
import { progress } from "../../kit/math/motion";

export const glide = Easing.bezier(0.55, 0, 0.12, 1);
export const swell = Easing.bezier(0.45, 0, 0.55, 1);

export interface Leg<Values> {
  at: number;
  easing?: (value: number) => number;
  take: number;
  to: Partial<Values>;
}

export interface Path<Values> {
  from: Values;
  legs: readonly Leg<Values>[];
}

/** Legs add up instead of replacing each other, so they can overlap without a jerk. */
export function along<Key extends string>(
  { from, legs }: Path<Record<Key, number>>,
  seconds: number,
): Record<Key, number> {
  const now = { ...from };
  const planned = { ...from };

  for (const { at, easing = glide, take, to } of legs) {
    const amount = progress(seconds, { at, duration: take, easing });

    for (const key of Object.keys(to) as Key[]) {
      const target = to[key] ?? planned[key];
      now[key] += (target - planned[key]) * amount;
      planned[key] = target;
    }
  }

  return now;
}
