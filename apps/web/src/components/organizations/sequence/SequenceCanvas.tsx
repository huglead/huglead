"use client";

import type { SequenceStep } from "@huglead/shared/dtos";
import { useMemo, useRef } from "react";
import { useCanvasView } from "../../../hooks/useCanvasView";
import { useTextWidth } from "../../../hooks/useTextWidth";
import { layoutSequence } from "../../../lib/sequence-layout";
import { outlineSequence } from "../../../lib/sequence-outline";
import { CanvasStage, FIRST_CARD } from "./CanvasStage";
import { SequenceOutline } from "./SequenceOutline";
import { StepCard } from "./StepCard";

interface SequenceCanvasProps {
  campaignId: string;
  steps: readonly SequenceStep[];
}

export function SequenceCanvas({ campaignId, steps }: Readonly<SequenceCanvasProps>) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const measureText = useTextWidth();
  const layout = useMemo(() => layoutSequence(steps, measureText), [measureText, steps]);
  const outline = useMemo(() => outlineSequence(steps), [steps]);
  const plane = useCanvasView({ campaignId, canvasRef, layout });

  return (
    <>
      <div className="sr-only">
        <p>{FIRST_CARD}</p>
        <SequenceOutline steps={outline} />
      </div>
      <CanvasStage canvasRef={canvasRef} isReadOnly layout={layout} plane={plane}>
        {layout.steps.map((placed) => (
          <StepCard key={placed.entry.step.id} {...placed} />
        ))}
      </CanvasStage>
    </>
  );
}
