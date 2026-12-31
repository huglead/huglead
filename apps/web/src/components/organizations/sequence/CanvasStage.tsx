"use client";

import { UserPlusIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { ReactNode, RefObject } from "react";
import { useCanvasPan } from "../../../hooks/useCanvasPan";
import type { CanvasPlane } from "../../../lib/sequence-canvas";
import { CARD_BODY_HEIGHT, type SequenceLayout } from "../../../lib/sequence-layout";
import { CardTile } from "./CardTile";
import { PathPill } from "./PathPill";
import { CardFace, SequenceCard } from "./SequenceCard";
import { SequenceWires } from "./SequenceWires";

export const FIRST_CARD = "New lead";

interface CanvasStageProps {
  canvasRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  isReadOnly?: boolean;
  isStarted?: boolean;
  layout: SequenceLayout;
  onPress?: () => void;
  plane: CanvasPlane | null;
}

export function CanvasStage({
  canvasRef,
  children,
  isReadOnly = false,
  isStarted = false,
  layout,
  onPress,
  plane,
}: Readonly<CanvasStageProps>) {
  const pan = useCanvasPan({ onPress, ref: canvasRef });

  return (
    <div
      aria-label="Sequence"
      className={cn(
        "absolute inset-0 cursor-grab touch-pan-x touch-pan-y overflow-auto overscroll-x-contain",
        "[scrollbar-width:none] bg-canvas select-none active:cursor-grabbing",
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
            <SequenceWires hasArrows={isStarted} wires={layout.wires} />
            <SequenceCard height={CARD_BODY_HEIGHT} x={0}>
              <CardFace
                name={FIRST_CARD}
                tile={
                  <CardTile className="bg-success-tint text-success-ink">
                    <UserPlusIcon aria-hidden="true" />
                  </CardTile>
                }
                timing={null}
              />
            </SequenceCard>
            {children}
            {layout.pills.map((pill) => (
              <PathPill key={pill.id} {...pill} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
