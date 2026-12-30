"use client";

import { Modal } from "@huglead/ui";
import { useId } from "react";
import type { ActiveContent } from "../../lib/content-accounts";
import { DIALOG_WIDTH_CHECKOUT } from "../dialog-width";
import { DialogBody, DialogHeader } from "../DialogLayout";
import { ContentAccountList } from "./ContentAccountList";

interface ContentAccountsDialogProps {
  content: ActiveContent;
  onClose: () => void;
  organizationId: string;
  problem: string | null;
}

export function ContentAccountsDialog({
  content,
  onClose,
  organizationId,
  problem,
}: Readonly<ContentAccountsDialogProps>) {
  const titleId = useId();

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH_CHECKOUT}>
      <DialogHeader
        description="Posts go out to these accounts through AdaptlyPost."
        onClose={onClose}
        title="Accounts"
        titleId={titleId}
      />
      <DialogBody>
        <ContentAccountList content={content} organizationId={organizationId} problem={problem} />
      </DialogBody>
    </Modal>
  );
}
