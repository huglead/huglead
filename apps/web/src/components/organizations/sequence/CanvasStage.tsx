"use client";

import { cn } from "@huglead/ui";
import type { ReactNode, RefObject } from "react";
import { useCanvasPan } from "../../../hooks/useCanvasPan";
import type { CanvasPlane } from "../../../lib/sequence-canvas";
import type { SequenceLayout } from "../../../lib/sequence-layout";
import type { SequenceWay } from "../../../lib/sequence-way";
import { SequenceWires } from "./SequenceWires";

interface CanvasStageProps {
  canvasRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  isReadOnly?: boolean;
  isStarted?: boolean;
  layout: SequenceLayout;
  onPress?: () => void;
  plane: CanvasPlane | null;
  way?: SequenceWay | null;
}

export function CanvasStage({
  canvasRef,
  children,
  isReadOnly = false,
  isStarted = false,
  layout,
  onPress,
  plane,
  way = null,
}: Readonly<CanvasStageProps>) {
  const pan = useCanvasPan({ onPress, ref: canvasRef });

  // A scrolling layer with a background of its own paints over the round corners of the page.
  return (
    <div className="absolute inset-0 bg-canvas">
      <div
        aria-label="Sequence"
        className={cn(
          "size-full cursor-grab touch-pan-x touch-pan-y overflow-auto overscroll-x-contain",
          "[scrollbar-width:none] select-none active:cursor-grabbing",
          "[&::-webkit-scrollbar]:hidden",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        )}
        ref={canvasRef}
        role="group"
        tabIndex={isReadOnly ? 0 : -1}
        {...pan}
      >
        {plane === null ? null : (
          <div
            aria-hidden={isReadOnly ? true : undefined}
            className="relative canvas-dots"
            style={{
              backgroundPosition: `${plane.axis}px ${plane.top}px`,
              height: plane.height,
              width: plane.width,
            }}
          >
            <div
              className="absolute top-0 left-0"
              style={{ translate: `${plane.axis}px ${plane.top}px` }}
            >
              <SequenceWires hasArrows={isStarted} way={way} wires={layout.wires} />
              {children}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
