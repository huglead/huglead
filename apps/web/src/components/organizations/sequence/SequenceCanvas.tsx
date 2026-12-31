"use client";

import { UserPlusIcon } from "@heroicons/react/24/outline";
import type { SequenceStep } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";
import { useMemo } from "react";
import { useCanvasPan } from "../../../hooks/useCanvasPan";
import { useCanvasView } from "../../../hooks/useCanvasView";
import { useTextWidth } from "../../../hooks/useTextWidth";
import { CARD_BODY_HEIGHT, layoutSequence } from "../../../lib/sequence-layout";
import { outlineSequence } from "../../../lib/sequence-outline";
import { PathPill } from "./PathPill";
import { SequenceCard } from "./SequenceCard";
import { SequenceOutline } from "./SequenceOutline";
import { SequenceWires } from "./SequenceWires";
import { StepCard } from "./StepCard";

interface SequenceCanvasProps {
  campaignId: string;
  steps: readonly SequenceStep[];
}

const FIRST_CARD = "New lead";

export function SequenceCanvas({ campaignId, steps }: Readonly<SequenceCanvasProps>) {
  const measureText = useTextWidth();
  const layout = useMemo(() => layoutSequence(steps, measureText), [measureText, steps]);
  const outline = useMemo(() => outlineSequence(steps), [steps]);
  const { plane, ref } = useCanvasView(campaignId, layout);
  const pan = useCanvasPan(ref);

  return (
    <>
      <div className="sr-only">
        <p>{FIRST_CARD}</p>
        <SequenceOutline steps={outline} />
      </div>
      <div
        aria-label="Sequence"
        className={cn(
          "absolute inset-0 cursor-grab touch-pan-x touch-pan-y overflow-auto overscroll-x-contain",
          "[scrollbar-width:none] bg-canvas select-none active:cursor-grabbing",
          "[&::-webkit-scrollbar]:hidden",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        )}
        ref={ref}
        role="group"
        tabIndex={0}
        {...pan}
      >
        {plane === null ? null : (
          <div
            aria-hidden="true"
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
              <SequenceWires wires={layout.wires} />
              <SequenceCard
                height={CARD_BODY_HEIGHT}
                icon={<UserPlusIcon />}
                iconClassName="bg-success-tint text-success-ink"
                name={FIRST_CARD}
                timing={null}
                x={0}
                y={0}
              />
              {layout.steps.map((placed) => (
                <StepCard key={placed.entry.step.id} {...placed} />
              ))}
              {layout.pills.map((pill) => (
                <PathPill key={pill.id} {...pill} />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
