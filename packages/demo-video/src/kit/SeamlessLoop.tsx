import type { ReactNode } from "react";
import { AbsoluteFill, Freeze, useCurrentFrame, useVideoConfig } from "remotion";

interface SeamlessLoopProps {
  children: ReactNode;
  overlap?: number;
}

export function SeamlessLoop({ children, overlap = 0.5 }: Readonly<SeamlessLoopProps>) {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();
  const overlapFrames = overlap * fps;

  return (
    <AbsoluteFill>
      {children}
      {frame < overlapFrames ? (
        <AbsoluteFill style={{ opacity: 1 - frame / overlapFrames }}>
          <Freeze frame={durationInFrames + frame}>{children}</Freeze>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
}
