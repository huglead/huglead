import type { ComponentType } from "react";

export interface CardTexture {
  component: ComponentType;
  height: number;
  width: number;
}

export interface MotionBlur {
  ranges: readonly (readonly [from: number, to: number])[];
  samples: number;
}

export interface DemoVideo {
  component: ComponentType;
  durationInSeconds: number;
  fps?: number;
  height?: number;
  id: string;
  motionBlur?: MotionBlur;
  posterAt: number;
  textures?: Record<string, CardTexture>;
  width?: number;
}

export function textureFile(videoId: string, name: string): string {
  return `textures/${videoId}/${name}.png`;
}

export function textureCompositionId(videoId: string, name: string): string {
  return `texture-${videoId}-${name}`;
}
