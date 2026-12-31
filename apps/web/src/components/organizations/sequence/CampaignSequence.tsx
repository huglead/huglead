"use client";

import type { CampaignDto, SequenceStep, SequenceSummaryDto } from "@huglead/shared/dtos";
import { useSequence } from "../../../hooks/useSequence";
import { sequenceSummaryOf } from "../../../lib/sequences";
import { Note } from "../../Note";
import type { ProductSection } from "../product/ProductGate";
import { PickSequencePage } from "./PickSequencePage";
import { SequenceCanvas } from "./SequenceCanvas";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceLoadError } from "./SequenceLoadError";
import { SequenceSkeleton } from "./SequenceSkeleton";

interface CampaignSequenceProps extends Omit<ProductSection, "product"> {
  campaign: CampaignDto;
  summaries: readonly SequenceSummaryDto[];
}

const NO_STEPS: readonly SequenceStep[] = [];

export function CampaignSequence({
  campaign,
  canManage,
  isLapsed,
  organizationId,
  summaries,
}: Readonly<CampaignSequenceProps>) {
  const { status: lastStatus } = sequenceSummaryOf(summaries, campaign.id);
  const {
    data: sequence,
    isError,
    refetch,
  } = useSequence({ campaignId: campaign.id, enabled: !isLapsed, organizationId });
  const isPicked = sequence === undefined ? lastStatus !== null : sequence !== null;
  const status = sequence?.status ?? lastStatus;

  if (isError && sequence === undefined) {
    return <SequenceLoadError campaign={campaign} onRetry={() => void refetch()} />;
  }

  if (!isPicked && canManage) {
    return (
      <PickSequencePage
        campaignId={campaign.id}
        isLapsed={isLapsed}
        onOutdated={() => void refetch()}
      />
    );
  }

  if (isPicked && isLapsed) {
    return (
      <SequenceFrame campaign={campaign} status={status}>
        <div className="p-3.5">
          <Note tone="neutral">
            The steps are kept, and show again when your plan is active again.
          </Note>
        </div>
      </SequenceFrame>
    );
  }

  return (
    <SequenceFrame campaign={campaign} status={status}>
      {isPicked && sequence === undefined ? (
        <SequenceSkeleton />
      ) : (
        <SequenceCanvas campaignId={campaign.id} steps={sequence?.steps ?? NO_STEPS} />
      )}
    </SequenceFrame>
  );
}
