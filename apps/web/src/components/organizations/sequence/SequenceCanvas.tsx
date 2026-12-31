"use client";

import type { SendingAccountKind, SequencePeopleDto, SequenceStep } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { useMemo, useRef } from "react";
import { useCanvasView } from "../../../hooks/useCanvasView";
import { useTextWidth } from "../../../hooks/useTextWidth";
import { layoutSequence } from "../../../lib/sequence-layout";
import { outlineSequence } from "../../../lib/sequence-outline";
import { CanvasStage, FIRST_CARD } from "./CanvasStage";
import { EndNode } from "./EndNode";
import { SequenceOutline } from "./SequenceOutline";
import { StepCard } from "./StepCard";

interface SequenceCanvasProps {
  campaignId: string;
  heldOn?: readonly SendingAccountKind[];
  people?: SequencePeopleDto | null;
  steps: readonly SequenceStep[];
}

const NOTHING_HELD: readonly SendingAccountKind[] = [];

export function SequenceCanvas({
  campaignId,
  heldOn = NOTHING_HELD,
  people = null,
  steps,
}: Readonly<SequenceCanvasProps>) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const measureText = useTextWidth();
  const layout = useMemo(() => layoutSequence(steps, measureText), [measureText, steps]);
  const outline = useMemo(() => outlineSequence(steps, people), [people, steps]);
  const plane = useCanvasView({ campaignId, canvasRef, layout });

  return (
    <>
      <div className="sr-only">
        <p>{FIRST_CARD}</p>
        <SequenceOutline steps={outline} />
      </div>
      <CanvasStage
        canvasRef={canvasRef}
        isReadOnly
        isStarted={people !== null}
        layout={layout}
        plane={plane}
      >
        {layout.steps.map((placed) => {
          const { id, type } = placed.entry.step;

          return (
            <StepCard
              key={id}
              {...placed}
              count={people === null ? null : (people.steps[id] ?? 0)}
              isHeld={heldOn.includes(sequenceStepDefinitions[type].channel)}
            />
          );
        })}
        {people === null
          ? null
          : layout.wires
              .filter(({ isEnd }) => isEnd)
              .map(({ bottom, id, line, x }) => (
                <EndNode count={people.ends[line] ?? 0} key={id} x={x} y={bottom} />
              ))}
      </CanvasStage>
    </>
  );
}
