"use client";

import type { SequenceStep } from "@huglead/shared/dtos";
import {
  isLocked,
  isShut,
  PASSED,
  sequenceLimits,
  type LockedSteps,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useCanvasView, type CanvasFocus } from "../../../hooks/useCanvasView";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { useStepDrag, type StepDrag } from "../../../hooks/useStepDrag";
import { useTextWidth } from "../../../hooks/useTextWidth";
import {
  CARD_WIDTH,
  layoutSequence,
  wireIdOf,
  type PlacedStep,
  type PlacedWire,
} from "../../../lib/sequence-layout";
import { wordsBefore } from "../../../lib/sequence-words";
import { CanvasStage } from "./CanvasStage";
import { EditableStepCard, MOVING_HELP_ID, PASSED_HELP_ID } from "./EditableStepCard";
import { FirstCard } from "./FirstCard";
import { PathPill } from "./PathPill";
import type { CardLook } from "./SequenceCard";
import { StepCopy } from "./StepCopy";
import { StepGap } from "./StepGap";

const NARROW_GAP = 150;

interface SequenceTreeProps {
  addedId: string | null;
  campaignId: string;
  chosenId: string | null;
  desk: SequenceDesk;
  locked: LockedSteps;
  onOpenPlace: (placeId: string | null) => void;
  onPress: () => void;
  openPlace: string | null;
  panel: ReactNode;
  problems: readonly SequenceProblem[];
  steps: readonly SequenceStep[];
}

function focusOf(
  steps: readonly PlacedStep[],
  drag: StepDrag | null,
  shownId: string | null,
): CanvasFocus | null {
  if (drag !== null && drag.copy !== null) {
    return null;
  }

  const id = drag?.held.id ?? shownId;
  const placed = steps.find(({ entry }) => entry.step.id === id);

  if (placed === undefined) {
    return null;
  }

  const { entry, height, x, y } = placed;
  return { height, key: drag === null ? entry.step.id : wireIdOf(entry), x, y };
}

function gapWidth({ fork, index, isEnd }: PlacedWire): number {
  return index === 0 && fork !== null && isEnd ? NARROW_GAP : CARD_WIDTH;
}

export function SequenceTree({
  addedId,
  campaignId,
  chosenId,
  desk,
  locked,
  onOpenPlace,
  onPress,
  openPlace,
  panel,
  problems,
  steps,
}: Readonly<SequenceTreeProps>) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const measureText = useTextWidth();
  const { drag, lift, press, showOn, spoken } = useStepDrag({
    canvasRef,
    copyRef,
    locked,
    measureText,
    onDrop: desk.move,
    steps,
  });
  const shown = drag?.held.spot.steps ?? steps;
  const layout = useMemo(() => layoutSequence(shown, measureText), [measureText, shown]);
  const plane = useCanvasView({
    campaignId,
    canvasRef,
    focus: focusOf(layout.steps, drag, chosenId ?? addedId),
    hasPanel: chosenId !== null && drag === null,
    layout,
  });
  const isFull = layout.steps.length >= sequenceLimits.MAX_STEPS;

  useLayoutEffect(() => showOn(plane), [drag, plane, showOn]);

  const lookOf = (id: string, problem: string | null): CardLook => {
    if (drag?.held.id === id) {
      return drag.copy === null ? "lifted" : "slot";
    }

    if (chosenId === id) {
      return "selected";
    }

    return problem === null ? "open" : "wrong";
  };

  const cardOf = ({ entry: { hasWait, step }, height, x, y }: PlacedStep) => {
    const problem =
      problems
        .filter(({ id }) => id === step.id)
        .map(({ text }) => text)
        .join(". ") || null;

    return (
      <EditableStepCard
        desk={desk}
        height={height}
        id={step.id}
        isNew={addedId === step.id}
        isPassed={isLocked(locked, step.id)}
        key={step.id}
        look={lookOf(step.id, problem)}
        onLift={lift}
        onPress={press}
        problem={problem}
        type={step.type}
        wait={hasWait ? step.wait : null}
        x={x}
        y={y}
      />
    );
  };

  const gapAndCard = (wire: PlacedWire) => {
    const placed = layout.steps.find(({ entry }) => wireIdOf(entry) === wire.id);

    return [
      isFull || isShut(steps, wire, locked) ? null : (
        <StepGap
          desk={desk}
          index={wire.index}
          isFirst={steps.length === 0}
          isOpen={openPlace === wire.id}
          key={`gap-${wire.id}`}
          label={wordsBefore(steps, wire)}
          line={wire.line}
          onOpenChange={onOpenPlace}
          placeId={wire.id}
          width={gapWidth(wire)}
          x={wire.x}
          y={wire.top}
        />
      ),
      placed === undefined ? null : cardOf(placed),
    ];
  };

  return (
    <>
      <p className="sr-only" id={MOVING_HELP_ID}>
        Space picks the step up, the arrow keys move it.
      </p>
      {locked.size === 0 ? null : (
        <p className="sr-only" id={PASSED_HELP_ID}>
          {PASSED}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>
      <CanvasStage canvasRef={canvasRef} layout={layout} onPress={onPress} plane={plane}>
        <FirstCard />
        {drag === null
          ? layout.wires.flatMap(gapAndCard)
          : layout.steps
              .toSorted(
                (one, other) =>
                  drag.held.order.indexOf(one.entry.step.id) -
                  drag.held.order.indexOf(other.entry.step.id),
              )
              .map(cardOf)}
        {layout.pills.map((pill) => (
          <PathPill key={pill.id} pill={pill} />
        ))}
      </CanvasStage>
      {drag === null ? panel : null}
      <StepCopy drag={drag} ref={copyRef} steps={steps} />
    </>
  );
}
