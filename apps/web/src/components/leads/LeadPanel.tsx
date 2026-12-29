"use client";

import type { LeadDetailsDto, LeadHeadDto } from "@huglead/shared/dtos";
import { Drawer, Text } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import { useAnswerLead } from "../../hooks/useAnswerLead";
import { type LeadRef, useChangeLead } from "../../hooks/useChangeLead";
import { useLead } from "../../hooks/useLead";
import { useLeadSender } from "../../hooks/useLeadSender";
import { useOpenLead } from "../../hooks/useOpenLead";
import { isMissing } from "../../lib/api-response";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { LeadCompany } from "./LeadCompany";
import { LeadDecision } from "./LeadDecision";
import { LeadFacts } from "./LeadFacts";
import { LeadMessages } from "./LeadMessages";
import { LeadPanelHeader } from "./LeadPanelHeader";
import { LeadPanelSection } from "./LeadPanelSection";
import { LeadPanelSkeleton } from "./LeadPanelSkeleton";
import { LeadSignals } from "./LeadSignals";
import { LeadStepper } from "./LeadStepper";
import { LeadWhy } from "./LeadWhy";

interface LeadPanelProps extends LeadRef {
  neighbours: LeadNeighbours;
  onClose: () => void;
  onPickStatus: (leadId: string) => void;
  onStep: (step: LeadStep) => void;
  showsCampaign: boolean;
  summary: LeadHeadDto | undefined;
}

interface OpenLeadContentProps extends LeadRef {
  error: Error | null;
  lead: LeadDetailsDto | undefined;
  onPickStatus: (leadId: string) => void;
  onRetry: () => void;
  showsCampaign: boolean;
  summary: LeadHeadDto | undefined;
  titleId: string;
}

interface LeadPanelPlaceholderProps {
  error: Error | null;
  onRetry: () => void;
}

export function LeadPanel({
  leadId,
  neighbours,
  onChanged,
  onClose,
  onPickStatus,
  onStep,
  organizationId,
  showsCampaign,
  summary,
}: Readonly<LeadPanelProps>) {
  const titleId = useId();
  const topRef = useRef<HTMLDivElement>(null);
  const [hasStepped, setHasStepped] = useState(false);
  const { data: lead, error, refetch } = useLead(organizationId, leadId);
  const name = lead?.name ?? summary?.name;

  return (
    <Drawer labelledBy={titleId} onClose={onClose}>
      <div className="relative flex flex-1 flex-col" ref={topRef}>
        <div className="sticky top-0 z-30 h-0">
          <LeadStepper
            className="absolute top-4 right-2.5 rounded-control bg-bg-dialog sm:right-3.5"
            neighbours={neighbours}
            onClose={onClose}
            onStep={(step) => {
              setHasStepped(true);
              topRef.current?.scrollIntoView({ block: "start" });
              onStep(step);
            }}
          />
        </div>
        <Text aria-live="polite" className="sr-only">
          {hasStepped ? name : null}
        </Text>
        <OpenLeadContent
          error={error}
          key={leadId}
          lead={lead}
          leadId={leadId}
          onChanged={onChanged}
          onPickStatus={onPickStatus}
          onRetry={() => void refetch()}
          organizationId={organizationId}
          showsCampaign={showsCampaign}
          summary={summary}
          titleId={titleId}
        />
      </div>
    </Drawer>
  );
}

function OpenLeadContent({
  error,
  lead,
  leadId,
  onChanged,
  onPickStatus,
  onRetry,
  organizationId,
  showsCampaign,
  summary,
  titleId,
}: Readonly<OpenLeadContentProps>) {
  const changeLead = useChangeLead({ leadId, onChanged, organizationId });
  const sender = useLeadSender(leadId);
  const answers = useAnswerLead({ leadId, organizationId });
  const openLead = useOpenLead({ lead, leadId, organizationId });

  return (
    <>
      <LeadPanelHeader
        changeLead={changeLead}
        details={isMissing(error) ? undefined : lead}
        lead={lead ?? summary}
        onPickStatus={onPickStatus}
        organizationId={organizationId}
        showsCampaign={showsCampaign}
        titleId={titleId}
      />

      {lead === undefined || isMissing(error) ? (
        <LeadPanelPlaceholder error={error} onRetry={onRetry} />
      ) : (
        <>
          <LeadWhy lead={lead} />
          <LeadMessages
            answers={answers}
            changeLead={changeLead}
            lead={lead}
            openLead={openLead}
            sender={sender}
          />
          <LeadSignals lead={lead} />
          <LeadCompany lead={lead} organizationId={organizationId} />
          <LeadFacts lead={lead} organizationId={organizationId} />
          <LeadDecision changeLead={changeLead} lead={lead} />
        </>
      )}
    </>
  );
}

function LeadPanelPlaceholder({ error, onRetry }: Readonly<LeadPanelPlaceholderProps>) {
  if (error === null) {
    return <LeadPanelSkeleton />;
  }

  return (
    <LeadPanelSection>
      {isMissing(error) ? (
        <Text className="text-fg-soft">This lead is no longer here.</Text>
      ) : (
        <LoadErrorRetry message="We couldn't load this lead." onRetry={onRetry} />
      )}
    </LeadPanelSection>
  );
}
