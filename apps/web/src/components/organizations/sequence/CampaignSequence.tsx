"use client";

import type { CampaignDto, SequenceStep, SequenceSummaryDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { useRef, useState } from "react";
import { useSequence } from "../../../hooks/useSequence";
import { EDITING_TEXT, sequenceSummaryOf } from "../../../lib/sequences";
import { wasStarting } from "../../../lib/start-login";
import { Note } from "../../Note";
import type { ProductSection } from "../product/ProductGate";
import { EditingNote } from "./EditingNote";
import { PickSequencePage } from "./PickSequencePage";
import { SequenceCanvas } from "./SequenceCanvas";
import { SequenceEditor } from "./SequenceEditor";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceLoadError } from "./SequenceLoadError";
import { SequenceSkeleton } from "./SequenceSkeleton";
import { StartedSequence } from "./StartedSequence";

interface CampaignSequenceProps extends Omit<ProductSection, "product"> {
  campaign: CampaignDto;
  isBackFromLogin: boolean;
  summaries: readonly SequenceSummaryDto[];
}

const NO_STEPS: readonly SequenceStep[] = [];

export function CampaignSequence({
  campaign,
  canManage,
  isBackFromLogin,
  isLapsed,
  organizationId,
  summaries,
}: Readonly<CampaignSequenceProps>) {
  const [isJustPicked, setIsJustPicked] = useState(false);
  const [isStartingAgain, setIsStartingAgain] = useState(
    () => isBackFromLogin && wasStarting(campaign.id),
  );
  const pressedRef = useRef(false);
  const summary = sequenceSummaryOf(summaries, campaign.id);
  const {
    data: sequence,
    dataUpdatedAt,
    isError,
    refetch,
  } = useSequence({ campaignId: campaign.id, enabled: !isLapsed, organizationId });
  const isPicked = sequence === undefined ? summary.status !== null : sequence !== null;
  const status = sequence?.status ?? summary.status;
  const isEditing = sequence?.isEditing ?? summary.isEditing;

  if (isStartingAgain && sequence !== undefined && (status !== "paused" || isEditing)) {
    setIsStartingAgain(false);
  }

  const page = () => {
    if (isError && sequence === undefined) {
      return <SequenceLoadError campaign={campaign} onRetry={() => void refetch()} />;
    }

    if (!isPicked && canManage) {
      return (
        <PickSequencePage
          campaignId={campaign.id}
          isLapsed={isLapsed}
          onOutdated={() => void refetch()}
          onPicked={() => setIsJustPicked(true)}
        />
      );
    }

    if (isPicked && isLapsed) {
      return (
        <SequenceFrame campaign={campaign} held={summary} isEditing={isEditing} status={status}>
          <div className="p-3.5">
            <Note tone="neutral">
              The steps are kept, and show again when your plan is active again.
            </Note>
          </div>
        </SequenceFrame>
      );
    }

    if (canManage && !isLapsed && sequence != null && (status === "draft" || isEditing)) {
      return (
        <SequenceEditor
          campaign={campaign}
          isBackFromLogin={isBackFromLogin}
          isJustPicked={isJustPicked}
          organizationId={organizationId}
          pressedRef={pressedRef}
          sequence={sequence}
        />
      );
    }

    if (sequence != null && status !== "draft" && !isEditing) {
      return (
        <StartedSequence
          campaign={campaign}
          canManage={canManage}
          countedAt={dataUpdatedAt}
          isStartingAgain={isStartingAgain}
          onRecount={() => void refetch()}
          onStartAgain={setIsStartingAgain}
          organizationId={organizationId}
          pressedRef={pressedRef}
          sequence={sequence}
        />
      );
    }

    return (
      <SequenceFrame
        campaign={campaign}
        held={summary}
        isEditing={isEditing}
        notes={isEditing ? <EditingNote /> : null}
        status={status}
      >
        {isPicked && sequence === undefined ? (
          <SequenceSkeleton />
        ) : (
          <SequenceCanvas campaignId={campaign.id} steps={sequence?.steps ?? NO_STEPS} />
        )}
      </SequenceFrame>
    );
  };

  return (
    <>
      <Text className="sr-only" role="status">
        {isEditing && !isLapsed ? EDITING_TEXT : null}
      </Text>
      {page()}
    </>
  );
}
