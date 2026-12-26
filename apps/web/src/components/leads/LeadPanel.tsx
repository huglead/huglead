"use client";

import type { LeadDetailsDto, LeadHeadDto } from "@huglead/shared/dtos";
import { Drawer, Text } from "@huglead/ui";
import { useId } from "react";
import { useChangeLead } from "../../hooks/useChangeLead";
import { useLead } from "../../hooks/useLead";
import { useOpenLead } from "../../hooks/useOpenLead";
import { isMissing } from "../../lib/api-response";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { LeadDecision } from "./LeadDecision";
import { LeadFacts } from "./LeadFacts";
import { LeadMessages } from "./LeadMessages";
import { LeadPanelHeader } from "./LeadPanelHeader";
import { LeadPanelSection } from "./LeadPanelSection";
import { LeadPanelSkeleton } from "./LeadPanelSkeleton";
import { LeadSignals } from "./LeadSignals";
import { LeadWhy } from "./LeadWhy";

interface LeadPanelProps {
  leadId: string;
  onChanged: (lead: LeadDetailsDto) => void;
  onClose: () => void;
  onPickStatus: (leadId: string) => void;
  organizationId: string;
  summary: LeadHeadDto | undefined;
}

export function LeadPanel({
  leadId,
  onChanged,
  onClose,
  onPickStatus,
  organizationId,
  summary,
}: Readonly<LeadPanelProps>) {
  const titleId = useId();
  const changeLead = useChangeLead({ leadId, onChanged, organizationId });
  const { data: lead, error, refetch } = useLead(organizationId, leadId);
  const openLead = useOpenLead({ leadId, organizationId, status: lead?.status });

  return (
    <Drawer labelledBy={titleId} onClose={onClose}>
      <LeadPanelHeader
        changeLead={changeLead}
        lead={lead ?? summary}
        onClose={onClose}
        onPickStatus={onPickStatus}
        titleId={titleId}
      />

      {lead === undefined || isMissing(error) ? (
        <LeadPanelPlaceholder error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <LeadWhy lead={lead} />
          <LeadMessages changeLead={changeLead} lead={lead} openLead={openLead} />
          <LeadSignals signals={lead.signals} />
          <LeadFacts lead={lead} />
          <LeadDecision changeLead={changeLead} lead={lead} />
        </>
      )}
    </Drawer>
  );
}

interface LeadPanelPlaceholderProps {
  error: Error | null;
  onRetry: () => void;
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
