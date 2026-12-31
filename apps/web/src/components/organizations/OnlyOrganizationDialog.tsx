"use client";

import { Button, Modal, Text } from "@huglead/ui";
import { useId } from "react";
import { DIALOG_WIDTH } from "../dialog-width";
import { DialogBody, DialogFooter, DialogHeader } from "../DialogLayout";

interface OnlyOrganizationDialogProps {
  onClose: () => void;
}

export function OnlyOrganizationDialog({ onClose }: Readonly<OnlyOrganizationDialogProps>) {
  const titleId = useId();
  const reasonId = useId();

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH}>
      <DialogHeader onClose={onClose} title="Delete organization" titleId={titleId} />
      <DialogBody className="pt-1.25">
        <Text className="text-fg-muted" id={reasonId}>
          You can&apos;t delete your only organization.
        </Text>
      </DialogBody>
      <DialogFooter>
        <Button
          aria-describedby={reasonId}
          autoFocus
          className="max-sm:w-full"
          onClick={onClose}
          size="dialog"
        >
          OK
        </Button>
      </DialogFooter>
    </Modal>
  );
}
