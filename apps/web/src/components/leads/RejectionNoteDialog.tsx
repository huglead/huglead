"use client";

import { productLimits } from "@huglead/shared/constants";
import { LabeledField, Modal, Textarea } from "@huglead/ui";
import { useId, useState, type SubmitEvent } from "react";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { rejectionNoteProblem } from "../../lib/changed-leads";
import { DIALOG_WIDTH } from "../dialog-width";
import { DialogActions, DialogBody, DialogHeader } from "../DialogLayout";

interface RejectionNoteDialogProps {
  changeLead: ChangeLead;
  name: string;
  note: string;
  onClose: () => void;
}

const NOT_SAVED = "The reason wasn't saved. Try again.";

export function RejectionNoteDialog({
  changeLead: { change, statusOf },
  name,
  note,
  onClose,
}: Readonly<RejectionNoteDialogProps>) {
  const fieldId = useId();
  const titleId = useId();
  const [text, setText] = useState(note);
  const [problem, setProblem] = useState<string | null>(null);
  const status = statusOf("reject");

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = rejectionNoteProblem(text);
    setProblem(found);

    if (found === null) {
      change(
        { rejection: { note: text, reason: "other" }, type: "reject" },
        { onError: () => setProblem(NOT_SAVED), onSuccess: onClose },
      );
    } else {
      document.getElementById(fieldId)?.focus();
    }
  };

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH}>
      <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={handleSubmit}>
        <DialogHeader
          onClose={onClose}
          title={<span className="line-clamp-2 wrap-anywhere">{`Why isn't ${name} a fit?`}</span>}
          titleId={titleId}
        />
        <DialogBody>
          <LabeledField error={problem ?? undefined} htmlFor={fieldId} label="Reason" required>
            <Textarea
              autoFocus
              id={fieldId}
              maxLength={productLimits.rejectionNote.MAX_LENGTH}
              onChange={(event) => {
                setProblem(null);
                setText(event.target.value);
              }}
              value={text}
            />
          </LabeledField>
        </DialogBody>
        <DialogActions failedLabel="Try again" onCancel={onClose} status={status} type="submit">
          Save
        </DialogActions>
      </form>
    </Modal>
  );
}
