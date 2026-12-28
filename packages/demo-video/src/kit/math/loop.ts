import { interpolate } from "remotion";

interface WaveOptions {
  cycles?: number;
  phase?: number;
}

export function loopWave(
  seconds: number,
  duration: number,
  { cycles = 1, phase = 0 }: WaveOptions = {},
): number {
  return Math.sin(2 * Math.PI * ((Math.round(cycles) * seconds) / duration + phase));
}

interface LoopFadeOptions {
  empty?: number;
  fade?: number;
}

export function loopFade(
  seconds: number,
  duration: number,
  { empty = 0.15, fade = 0.5 }: LoopFadeOptions = {},
): number {
  return interpolate(seconds, [0, fade, duration - empty - fade, duration - empty], [0, 1, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}
