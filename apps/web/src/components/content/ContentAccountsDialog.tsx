"use client";

import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Modal } from "@huglead/ui";
import { useId } from "react";
import type { ActiveContent } from "../../lib/content-accounts";
import { connectedNetworks } from "../../lib/content-posts";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { DIALOG_WIDTH_CHECKOUT } from "../dialog-width";
import { DialogBody, DialogHeader } from "../DialogLayout";
import { ContentAccountList } from "./ContentAccountList";
import { StartWithStory } from "./StartWithStory";

interface ContentAccountsDialogProps {
  content: ActiveContent;
  firstStory: NewsStoryDto | null;
  onClose: () => void;
  onGenerate: (story: NewsStoryDto) => void;
  problem: string | null;
  waitingStory: NewsStoryDto | null;
}

export function ContentAccountsDialog({
  content,
  firstStory,
  onClose,
  onGenerate,
  problem,
  waitingStory,
}: Readonly<ContentAccountsDialogProps>) {
  const titleId = useId();
  const { id: organizationId, slug } = useActiveOrganization();
  const canGenerate = connectedNetworks(content.accounts).length > 0;
  const story = waitingStory ?? firstStory;
  const isAccountNeeded = waitingStory !== null && !canGenerate;

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH_CHECKOUT}>
      <DialogHeader
        description="Posts go out to these accounts through AdaptlyPost."
        onClose={onClose}
        title={isAccountNeeded ? "Connect an account first" : "Accounts"}
        titleId={titleId}
      />
      <DialogBody>
        <ContentAccountList
          content={content}
          organizationId={organizationId}
          problem={problem}
          storyId={waitingStory?.id}
        />
        {canGenerate && story !== null ? (
          <StartWithStory
            isAskedFor={waitingStory !== null}
            onGenerate={onGenerate}
            organizationSlug={slug}
            story={story}
          />
        ) : null}
      </DialogBody>
    </Modal>
  );
}
