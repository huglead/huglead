import { useCurrentFrame, useVideoConfig } from "remotion";

export function useSeconds(): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return frame / fps;
}

export function useDuration(): number {
  const { durationInFrames, fps } = useVideoConfig();

  return durationInFrames / fps;
}
