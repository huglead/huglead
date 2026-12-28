"use client";

import type { ButtonStatus } from "@huglead/ui";
import { Modal } from "@huglead/ui";
import type { ReactNode, SubmitEventHandler } from "react";
import { useId } from "react";
import { DialogActions, DialogBody, DialogHeader } from "./DialogLayout";
import { DIALOG_WIDTH } from "./dialog-width";

interface ModalFormShellProps {
  children: ReactNode;
  description?: ReactNode;
  disabled: boolean;
  doneLabel: string;
  failedLabel: string;
  invalid: boolean;
  locked?: boolean;
  onClose: () => void;
  onSubmit: SubmitEventHandler<HTMLFormElement>;
  status: ButtonStatus;
  submitIcon?: ReactNode;
  submitLabel: string;
  title: string;
}

export function ModalFormShell({
  children,
  description,
  disabled,
  doneLabel,
  failedLabel,
  invalid,
  locked = false,
  onClose,
  onSubmit,
  status,
  submitIcon,
  submitLabel,
  title,
}: Readonly<ModalFormShellProps>) {
  const titleId = useId();

  const close = () => {
    if (!locked) {
      onClose();
    }
  };

  return (
    <Modal labelledBy={titleId} onClose={close} width={DIALOG_WIDTH}>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
        <DialogHeader
          closeDisabled={locked}
          description={description}
          onClose={close}
          title={title}
          titleId={titleId}
        />
        <DialogBody>{children}</DialogBody>

        <DialogActions
          cancelDisabled={locked}
          disabled={disabled}
          doneLabel={doneLabel}
          failedLabel={failedLabel}
          onCancel={close}
          softDisabled={invalid}
          status={status}
          type="submit"
        >
          {status === "pending" ? null : submitIcon}
          {submitLabel}
        </DialogActions>
      </form>
    </Modal>
  );
}
