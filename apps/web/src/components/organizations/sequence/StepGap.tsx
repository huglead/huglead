"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import type { SequenceStepType } from "@huglead/shared/dtos";
import { choicesAt, sequenceStepDefinitions } from "@huglead/shared/sequence";
import { ButtonIcon, cn, OptionsMenu } from "@huglead/ui";
import { memo, useRef, useState } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { cardButton } from "../../../lib/sequence-focus";
import { GAP_HEIGHT } from "../../../lib/sequence-layout";
import { StepTile } from "./StepTile";

interface StepGapProps {
  desk: SequenceDesk;
  index: number;
  isFirst: boolean;
  isOpen: boolean;
  label: string;
  line: string;
  onOpenChange: (placeId: string | null) => void;
  placeId: string;
  width: number;
  x: number;
  y: number;
}

export const StepGap = memo(function StepGap({
  desk,
  index,
  isFirst,
  isOpen,
  label,
  line,
  onOpenChange,
  placeId,
  width,
  x,
  y,
}: Readonly<StepGapProps>) {
  const addedRef = useRef<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const [choices, setChoices] = useState<readonly SequenceStepType[]>([]);

  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);

    if (isOpen) {
      setChoices(choicesAt(desk.steps(), { index, line }, desk.locked()));
    }
  }

  return (
    <div
      className="group/gap absolute top-0 left-0 grid place-items-center canvas-glide"
      style={{ height: GAP_HEIGHT, translate: `calc(${x}px - 50%) ${y}px`, width }}
    >
      <OptionsMenu
        align="center"
        className="max-h-(--available-height) w-54"
        focusAfterPick={() => cardButton(addedRef.current)}
        isOpen={isOpen}
        onOpenChange={(isNowOpen) => onOpenChange(isNowOpen ? placeId : null)}
        options={choices.map((type) => ({
          icon: <StepTile size="sm" type={type} />,
          label: sequenceStepDefinitions[type].name,
          onPick: () => {
            addedRef.current = desk.addStep({ index, line }, type);
          },
        }))}
        sideOffset={6}
        trigger={
          <ButtonIcon
            aria-label={`Add a step after ${label}`}
            className={cn(
              "transition-[opacity,scale,background-color] duration-150 ease-snap",
              isFirst
                ? ""
                : cn(
                    "scale-70 opacity-0 group-hover/gap:scale-100 group-hover/gap:opacity-100",
                    "focus-visible:scale-100 focus-visible:opacity-100",
                    "data-popup-open:scale-100 data-popup-open:opacity-100",
                    "pointer-coarse:scale-100 pointer-coarse:opacity-100",
                  ),
            )}
            data-place={placeId}
            size="xs"
            variant="add"
          >
            <PlusIcon aria-hidden="true" className="size-4 stroke-2" />
          </ButtonIcon>
        }
      />
    </div>
  );
});
