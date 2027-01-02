"use client";

import { ExclamationCircleIcon } from "@heroicons/react/24/outline";
import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { ActionHint, Button, cn } from "@huglead/ui";
import { memo, type PointerEvent } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { CardHead, CardName, SequenceCard, type CardLook } from "./SequenceCard";
import { StepMenu } from "./StepMenu";
import { StepTile } from "./StepTile";
import { TimingPopover } from "./TimingPopover";

export const MOVING_HELP_ID = "how-to-move-a-step";
export const PASSED_HELP_ID = "why-a-step-stays";

interface EditableStepCardProps {
  desk: SequenceDesk;
  height: number;
  id: string;
  isNew: boolean;
  isPassed: boolean;
  look: CardLook;
  onLift: (id: string) => void;
  onPress: (event: PointerEvent<HTMLElement>, id: string) => void;
  problem: string | null;
  type: SequenceStepType;
  wait: SequenceStep["wait"] | null;
  x: number;
  y: number;
}

export const EditableStepCard = memo(function EditableStepCard({
  desk,
  height,
  id,
  isNew,
  isPassed,
  look,
  onLift,
  onPress,
  problem,
  type,
  wait,
  x,
  y,
}: Readonly<EditableStepCardProps>) {
  const { name } = sequenceStepDefinitions[type];
  const isInHead = wait !== null;
  const menu = (
    <StepMenu desk={desk} id={id} isInHead={isInHead} isShown={look === "selected"} name={name} />
  );

  return (
    <SequenceCard
      className={cn(isNew ? "animate-card-in" : "")}
      data-step={id}
      height={height}
      look={look}
      onPointerDown={(event) => onPress(event, id)}
      x={x}
      y={y}
    >
      {isInHead ? (
        <CardHead className="justify-between px-1">
          <TimingPopover
            onChange={(next) => desk.changeStep(id, { wait: next }, "wait")}
            wait={wait}
          />
          {menu}
        </CardHead>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <Button
          aria-describedby={isPassed ? PASSED_HELP_ID : MOVING_HELP_ID}
          aria-keyshortcuts={isPassed ? undefined : "Space Delete"}
          className={cn("size-full gap-2.75 rounded-card pl-2", isInHead ? "pr-3" : "pr-10.75")}
          color="strong"
          insetFocus
          onClick={() => desk.choose(id)}
          onKeyDown={(event) => {
            if (event.key === " " && !isPassed) {
              event.preventDefault();
              onLift(id);
            }
          }}
          onKeyUp={(event) => {
            if (event.key === " " && !isPassed) {
              event.preventDefault();
            }
          }}
          variant="bare"
        >
          <StepTile type={type} />
          <CardName>{name}</CardName>
          {problem === null ? null : (
            <ActionHint className="text-danger" hint={problem}>
              <ExclamationCircleIcon aria-hidden="true" className="size-4.75" />
              <span className="sr-only">{problem}</span>
            </ActionHint>
          )}
        </Button>
        {isInHead ? null : (
          <span className="absolute top-1/2 right-1 flex -translate-y-1/2">{menu}</span>
        )}
      </div>
    </SequenceCard>
  );
});
