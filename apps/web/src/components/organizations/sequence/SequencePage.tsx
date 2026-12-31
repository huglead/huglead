"use client";

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { useChosenCampaign } from "../../../hooks/useChosenCampaign";
import { useSequences } from "../../../hooks/useSequences";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AppPage } from "../../shell/AppPage";
import { ProductGate } from "../product/ProductGate";
import { CampaignSequence } from "./CampaignSequence";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceLoadError } from "./SequenceLoadError";
import { SequenceSkeleton } from "./SequenceSkeleton";

const frame = (content: ReactNode) => (
  <AppPage capped title="Sequence">
    {content}
  </AppPage>
);

export function SequencePage() {
  const { id } = useActiveOrganization();
  const {
    data: sequences,
    isError: isFlagUnknown,
    refetch: askAgain,
  } = useSequences(id, {
    enabled: true,
  });
  const { campaign, isError, isLoading, refetch } = useChosenCampaign(id);

  if (sequences?.status === "off") {
    notFound();
  }

  const skeleton = (
    <SequenceFrame campaign={campaign} isLoading={isLoading}>
      <SequenceSkeleton />
    </SequenceFrame>
  );

  return (
    <ProductGate frame={frame} skeleton={skeleton}>
      {({ canManage, isLapsed, organizationId }) => {
        if (sequences === undefined) {
          return isFlagUnknown ? (
            <SequenceLoadError campaign={campaign} onRetry={() => void askAgain()} />
          ) : (
            skeleton
          );
        }

        if (campaign === null) {
          return isError ? (
            <SequenceLoadError campaign={campaign} onRetry={() => void refetch()} />
          ) : (
            skeleton
          );
        }

        return (
          <CampaignSequence
            campaign={campaign}
            canManage={canManage}
            isLapsed={isLapsed}
            key={campaign.id}
            organizationId={organizationId}
            summaries={sequences.campaigns}
          />
        );
      }}
    </ProductGate>
  );
}
