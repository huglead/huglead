"use client";

import {
  DocumentDuplicateIcon,
  EllipsisHorizontalIcon,
  PencilSquareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  deleteCost,
  duplicateReason,
  entryOf,
  hasSettings,
  isLocked,
  PASSED,
} from "@huglead/shared/sequence";
import { ButtonIcon, cn, OptionsMenu, type MenuOption } from "@huglead/ui";
import { useState } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";

interface StepMenuProps {
  desk: SequenceDesk;
  id: string;
  isInHead: boolean;
  isShown: boolean;
  name: string;
}

function optionsFor(desk: SequenceDesk, id: string): MenuOption[] {
  const steps = desk.steps();
  const entry = entryOf(steps, id);

  if (entry === null) {
    return [];
  }

  const locked = desk.locked();
  const isPassed = isLocked(locked, id);
  const others = isPassed ? 0 : deleteCost(steps, entry) - 1;
  const edit = {
    icon: <PencilSquareIcon className="text-sidebar-icon" />,
    label: "Edit",
    onPick: () => desk.choose(id),
  };

  return [
    ...(hasSettings(entry.step.type) ? [edit] : []),
    {
      icon: <DocumentDuplicateIcon className="text-sidebar-icon" />,
      label: "Duplicate",
      onPick: () => desk.duplicate(id),
      reasonAgainst: duplicateReason(steps, entry, locked),
    },
    {
      hint: others > 0 ? `and ${String(others)} more` : undefined,
      icon: <TrashIcon />,
      isDanger: true,
      label: "Delete",
      onPick: () => desk.deleteStep(id),
      reasonAgainst: isPassed ? PASSED : null,
    },
  ];
}

export function StepMenu({ desk, id, isInHead, isShown, name }: Readonly<StepMenuProps>) {
  const [options, setOptions] = useState<readonly MenuOption[]>([]);

  return (
    <OptionsMenu
      aria-label={`More for ${name}`}
      onOpenChange={(isOpen) => {
        if (isOpen) {
          setOptions(optionsFor(desk, id));
        }
      }}
      options={options}
      sideOffset={6}
      trigger={
        <ButtonIcon
          className={cn(
            isShown
              ? ""
              : cn(
                  "opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100",
                  "data-popup-open:opacity-100 pointer-coarse:opacity-100",
                ),
          )}
          size={isInHead ? "xs" : "sm"}
          variant="row"
        >
          <EllipsisHorizontalIcon className="size-4.5" />
        </ButtonIcon>
      }
    />
  );
}
