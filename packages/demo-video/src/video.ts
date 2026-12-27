import type { ComponentType } from "react";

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
  width?: number;
}
