"use client";

import { DocumentDuplicateIcon, TrashIcon } from "@heroicons/react/24/outline";
import type { SequenceLeadsDto } from "@huglead/shared/dtos";
import {
  duplicateReason,
  isLocked,
  isSplitStep,
  PASSED,
  sequenceLimits,
  sequenceStepDefinitions,
  type SequenceEntry,
  type SequenceField,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import {
  ActionHint,
  Button,
  ButtonIcon,
  Heading,
  Stepper,
  Text,
  useDismissable,
} from "@huglead/ui";
import { useCallback, useEffect, useRef } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { cardButton } from "../../../lib/sequence-focus";
import { Note } from "../../Note";
import { CanvasPanel } from "./CanvasPanel";
import { StepTexts } from "./StepTexts";
import { StepTile } from "./StepTile";

interface StepPanelProps {
  desk: SequenceDesk;
  entry: SequenceEntry;
  fixingField: SequenceField | null;
  leads: SequenceLeadsDto;
  onEditHtml: () => void;
  problems: readonly SequenceProblem[];
}

export function StepPanel({
  desk,
  entry,
  fixingField,
  leads,
  onEditHtml,
  problems,
}: Readonly<StepPanelProps>) {
  const { step } = entry;
  const { id, type } = step;
  const { name } = sequenceStepDefinitions[type];
  const panelRef = useRef<HTMLElement>(null);
  const misplaced = problems.find(({ field }) => field === "place");
  const locked = desk.locked();
  const isPassed = isLocked(locked, id);
  const reason = duplicateReason(desk.steps(), entry, locked);

  const close = useCallback(() => {
    const hasFocus = panelRef.current?.contains(document.activeElement) === true;
    desk.choose(null);

    if (hasFocus) {
      cardButton(id)?.focus({ preventScroll: true });
    }
  }, [desk, id]);

  useDismissable(true, close, undefined, { closeOnOutsideClick: false });

  useEffect(() => {
    const { current: panel } = panelRef;

    if (fixingField !== null) {
      (panel?.querySelector<HTMLElement>(`[name="${fixingField}"]`) ?? panel)?.focus();
    } else if (document.activeElement?.matches("[data-step] :focus-visible") === true) {
      panel?.focus({ preventScroll: true });
    }
  }, [fixingField, id]);

  return (
    <CanvasPanel
      footer={
        <>
          <ActionHint hint={isPassed ? PASSED : "Delete"}>
            <ButtonIcon
              aria-label="Delete"
              onClick={() => desk.deleteStep(id)}
              size="base"
              softDisabled={isPassed}
              variant="danger-hover"
            >
              <TrashIcon />
            </ButtonIcon>
          </ActionHint>
          <ActionHint hint={reason ?? "Duplicate"}>
            <ButtonIcon
              aria-label="Duplicate"
              onClick={() => {
                if (reason === null) {
                  desk.duplicate(id);
                }
              }}
              size="base"
              softDisabled={reason !== null}
            >
              <DocumentDuplicateIcon />
            </ButtonIcon>
          </ActionHint>
          <Button className="ml-auto" onClick={close}>
            Done
          </Button>
        </>
      }
      header={
        <>
          <StepTile type={type} />
          <Heading className="min-w-0 flex-1 truncate text-base/5.5" level={2}>
            {name}
          </Heading>
        </>
      }
      label={name}
      onClose={close}
      ref={panelRef}
    >
      <div className="flex flex-col gap-5">
        {misplaced === undefined ? null : <Note tone="danger">{misplaced.text}</Note>}
        <StepTexts
          desk={desk}
          entry={entry}
          key={id}
          leads={leads}
          onEditHtml={onEditHtml}
          problems={problems}
        />
        {isSplitStep(step) ? (
          <div className="flex flex-col gap-1.75">
            <span className="text-label/5 font-medium text-fg-soft">
              {type === "connect" ? "Wait for an answer" : "Wait for a reply"}
            </span>
            <div className="flex items-center gap-2.5">
              <Stepper
                label="Days"
                max={sequenceLimits.MAX_DAYS_FOR_AN_ANSWER}
                min={1}
                onValueChange={(within) => desk.changeStep(id, { within }, "within")}
                value={step.within}
              />
              <Text as="span" className="text-fg-soft">
                {step.within === 1 ? "day" : "days"}
              </Text>
            </div>
          </div>
        ) : null}
      </div>
    </CanvasPanel>
  );
}
