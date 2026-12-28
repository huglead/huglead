import { Easing, interpolate, spring } from "remotion";

export const ease = {
  camera: Easing.bezier(0.7, 0, 0.1, 1),
  enter: Easing.bezier(0.22, 1, 0.36, 1),
  exit: Easing.bezier(0.4, 0, 1, 1),
  linear: Easing.linear,
  panel: Easing.bezier(0.32, 0.72, 0, 1),
  travel: Easing.bezier(0.45, 0, 0.1, 1),
} as const;

export const beat = {
  camera: 0.6,
  cursor: 0.55,
  domino: 0.14,
  enter: 0.45,
  exit: 0.27,
  hold: 2.6,
  panel: 0.7,
  press: 0.2,
  settle: 0.15,
  stagger: 0.055,
  word: 0.09,
} as const;

export const springs = {
  panel: { damping: 32, stiffness: 260 },
  physical: { damping: 11, stiffness: 90 },
} as const;

const SHORT_LIST = 6;
const SPRING_FPS = 60;

interface ProgressOptions {
  at?: number;
  duration?: number;
  easing?: (value: number) => number;
}

export function progress(
  seconds: number,
  { at = 0, duration = beat.enter, easing = ease.enter }: ProgressOptions = {},
): number {
  return interpolate(seconds, [at, at + duration], [0, 1], {
    easing,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}

export function springAt(seconds: number, at: number, preset: keyof typeof springs): number {
  return spring({ config: springs[preset], fps: SPRING_FPS, frame: (seconds - at) * SPRING_FPS });
}

export function staggerAt(at: number, index: number, count: number): number {
  return at + index * (count > SHORT_LIST ? beat.domino : beat.stagger);
}

export function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export interface MotionStyle {
  filter?: string;
  opacity: number;
  transform: string;
}

interface RevealOptions {
  blur?: number;
  rise?: number;
  scale?: number;
}

export function revealStyle(
  amount: number,
  { blur = 6, rise = 10, scale = 0.96 }: RevealOptions = {},
): MotionStyle {
  return {
    filter: amount < 1 && blur > 0 ? `blur(${(1 - amount) * blur}px)` : undefined,
    opacity: amount,
    transform: `translateY(${(1 - amount) * rise}px) scale(${lerp(scale, 1, amount)})`,
  };
}

export function pressAt(seconds: number, at: number): number {
  const half = beat.press / 2;
  return interpolate(seconds, [at - half, at, at + half], [0, 1, 0], {
    easing: ease.travel,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}

export function pressStyle(amount: number): MotionStyle {
  return { opacity: 1 - 0.25 * amount, transform: `scale(${1 - 0.06 * amount})` };
}

export function hold(words: number): number {
  return words / 3 + 0.3;
}

export function checkedHold(text: string, seconds: number): number {
  const words = text.match(/\S+/gu)?.length ?? 0;

  if (seconds < hold(words)) {
    throw new Error(
      `"${text}" needs ${hold(words).toFixed(1)} s on screen, but gets ${seconds.toFixed(1)} s.`,
    );
  }

  return seconds;
}
