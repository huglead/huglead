"use client";

import { ExclamationCircleIcon } from "@heroicons/react/24/outline";
import type { SequenceStep } from "@huglead/shared/dtos";
import { entryOf, sequenceStepDefinitions, type SequenceProblem } from "@huglead/shared/sequence";
import { Button, Modal, Text } from "@huglead/ui";
import { useId } from "react";
import { thingsToFix } from "../../../lib/sequence-words";
import { DIALOG_WIDTH } from "../../dialog-width";
import { DialogBody, DialogFooter, DialogHeader } from "../../DialogLayout";

interface ThingsToFixDialogProps {
  onClose: () => void;
  onFix: (problem: SequenceProblem) => void;
  problems: readonly SequenceProblem[];
  steps: readonly SequenceStep[];
}

export function ThingsToFixDialog({
  onClose,
  onFix,
  problems,
  steps,
}: Readonly<ThingsToFixDialogProps>) {
  const titleId = useId();
  const nameOf = ({ id }: SequenceProblem): string | null => {
    const entry = id === null ? null : entryOf(steps, id);
    return entry === null ? null : sequenceStepDefinitions[entry.step.type].name;
  };

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH}>
      <DialogHeader onClose={onClose} title={thingsToFix(problems.length)} titleId={titleId} />
      <DialogBody>
        <ul className="-my-2.5 divide-y divide-border">
          {problems.map((problem) => {
            const { field, id, text } = problem;
            const name = nameOf(problem);

            return (
              <li
                className="flex items-center gap-2.75 py-2.5"
                key={`${id ?? ""}/${field}/${text}`}
              >
                <ExclamationCircleIcon
                  aria-hidden="true"
                  className="size-4.75 shrink-0 text-danger"
                />
                <Text className="min-w-0 flex-1 wrap-anywhere text-fg">
                  {name === null ? null : (
                    <>
                      <span className="font-medium">{name}</span> ·{" "}
                    </>
                  )}
                  {text}
                </Text>
                <Button color="neutral" onClick={() => onFix(problem)} size="sm" variant="outline">
                  Fix
                </Button>
              </li>
            );
          })}
        </ul>
      </DialogBody>
      <DialogFooter>
        <Button autoFocus color="neutral" onClick={onClose} size="dialog" variant="outline">
          Keep editing
        </Button>
      </DialogFooter>
    </Modal>
  );
}
