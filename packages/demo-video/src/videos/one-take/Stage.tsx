import type { ReactNode } from "react";
import { AbsoluteFill } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { Landscape } from "./Landscape";
import { cameraPose, FRAME } from "./timeline";

interface StageProps {
  children: ReactNode;
}

export function Stage({ children }: Readonly<StageProps>) {
  const { x, y, zoom } = cameraPose(useSeconds());

  return (
    <AbsoluteFill className="overflow-clip font-sans text-fg [text-rendering:geometricPrecision]">
      <Landscape />
      <div
        className="absolute top-0 left-0 size-0"
        style={{
          transform: `translate(${FRAME.width / 2}px, ${FRAME.height / 2}px) scale(${zoom}) translate(${-x}px, ${-y}px)`,
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  );
}
