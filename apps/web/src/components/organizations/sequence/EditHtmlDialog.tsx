"use client";

import type { SequenceLeadsDto } from "@huglead/shared/dtos";
import {
  emailHtmlOf,
  sequenceLimits,
  type SequenceEntry,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { Button, cn, Modal, Text } from "@huglead/ui";
import { useEffect, useId, useRef } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { emailPreview, type EmailStep } from "../../../lib/email-preview";
import { errorIn } from "../../../lib/sequence-words";
import { DIALOG_WIDTH_EDITOR } from "../../dialog-width";
import { DialogBody, DialogFooter, DialogHeader } from "../../DialogLayout";
import { EmailFrame } from "./EmailFrame";
import { StepTextField } from "./StepTextField";

const CODE_ROWS = 6;

interface EditHtmlDialogProps extends Pick<SequenceEntry, "context"> {
  desk: SequenceDesk;
  leads: SequenceLeadsDto;
  onClose: () => void;
  problems: readonly SequenceProblem[];
  step: EmailStep;
}

export function EditHtmlDialog({
  context: { threadId },
  desk,
  leads,
  onClose,
  problems,
  step,
}: Readonly<EditHtmlDialogProps>) {
  const titleId = useId();
  const codeRef = useRef<HTMLDivElement>(null);
  const { page, subject } = emailPreview({ leads, step, steps: desk.steps(), threadId });

  useEffect(() => codeRef.current?.querySelector("textarea")?.focus(), []);

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH_EDITOR}>
      <DialogHeader onClose={onClose} title="Edit HTML" titleId={titleId} />
      <DialogBody
        className={cn(
          "grid h-[min(41.25rem,100dvh-11.875rem)] flex-initial grid-cols-2",
          "max-[43.75rem]:grid-cols-1 max-[43.75rem]:grid-rows-[repeat(2,minmax(13.125rem,1fr))]",
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-col" ref={codeRef}>
          <StepTextField
            error={errorIn(problems, "html")}
            isCode
            label="HTML"
            leads={leads}
            limit={sequenceLimits.MAX_HTML_LENGTH}
            name="html"
            onChange={(html) => desk.changeStep(step.id, { html }, "html")}
            onLeave={desk.leaveField}
            rows={CODE_ROWS}
            value={emailHtmlOf(step)}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-control ring ring-border-strong">
          <Text
            className={cn(
              "shrink-0 truncate border-b border-border bg-bg-elevated px-4 py-2.5 font-medium",
              "text-fg",
            )}
          >
            {subject}
          </Text>
          <EmailFrame className="min-h-0 flex-1" page={page} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose} size="dialog">
          Done
        </Button>
      </DialogFooter>
    </Modal>
  );
}
