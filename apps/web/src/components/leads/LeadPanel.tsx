"use client";

import type { LeadDetailsDto, LeadHeadDto } from "@huglead/shared/dtos";
import { Drawer, Presence, Text } from "@huglead/ui";
import { type Ref, useEffect, useId, useRef, useState } from "react";
import { useAnswerLead } from "../../hooks/useAnswerLead";
import { type LeadRef, useChangeLead } from "../../hooks/useChangeLead";
import { useLead } from "../../hooks/useLead";
import { useLeadSender } from "../../hooks/useLeadSender";
import { useOpenLead } from "../../hooks/useOpenLead";
import { isMissing } from "../../lib/api-response";
import type { ContactFormOpener } from "../../lib/contact-form";
import type { StatusOfLead } from "../../lib/lead-labels";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { EditDetailsDialog } from "./EditDetailsDialog";
import { LeadCompany } from "./LeadCompany";
import { LeadDecision } from "./LeadDecision";
import { LeadMessages } from "./LeadMessages";
import { LeadPanelHeader } from "./LeadPanelHeader";
import { LeadPanelSection } from "./LeadPanelSection";
import { LeadPanelSkeleton } from "./LeadPanelSkeleton";
import { LeadSequence } from "./LeadSequence";
import { LeadSignals } from "./LeadSignals";
import { LeadWhy } from "./LeadWhy";

interface LeadPanelProps extends LeadRef {
  neighbours: LeadNeighbours;
  onClose: () => void;
  onPickStatus: (leadId: string) => void;
  onStep: (step: LeadStep) => void;
  summary: (LeadHeadDto & StatusOfLead) | undefined;
}

interface OpenLeadContentProps extends LeadRef {
  editRef: Ref<HTMLButtonElement>;
  error: Error | null;
  lead: LeadDetailsDto | undefined;
  onClose: () => void;
  onEdit: (opener: ContactFormOpener) => void;
  onPickStatus: (leadId: string) => void;
  onRetry: () => void;
  summary: (LeadHeadDto & StatusOfLead) | undefined;
  titleId: string;
}

interface Editing {
  leadId: string;
  opener: ContactFormOpener;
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
  summary,
}: Readonly<LeadPanelProps>) {
  const titleId = useId();
  const topRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const [hasStepped, setHasStepped] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const { data, error, refetch } = useLead(organizationId, leadId);
  const lead = isMissing(error) ? undefined : data;
  const name = data?.name ?? summary?.name;
  const isEditing = editing !== null;
  const edit = (opener: ContactFormOpener) => setEditing({ leadId, opener });

  if (isEditing && editing.leadId !== leadId) {
    setEditing(null);
  }

  useEffect(() => {
    if (!isEditing) {
      return;
    }

    return () => {
      if (topRef.current?.contains(document.activeElement) !== true) {
        const panel = topRef.current?.closest<HTMLElement>("[role=dialog]");
        (editRef.current ?? panel)?.focus({ preventScroll: true });
      }
    };
  }, [isEditing]);

  return (
    <Drawer labelledBy={titleId} onClose={onClose}>
      <div className="relative flex flex-1 flex-col" ref={topRef}>
        <Text aria-live="polite" className="sr-only">
          {hasStepped ? name : null}
        </Text>
        <OpenLeadContent
          editRef={editRef}
          error={error}
          key={leadId}
          lead={data}
          leadId={leadId}
          onChanged={onChanged}
          onClose={onClose}
          onEdit={edit}
          onPickStatus={onPickStatus}
          onRetry={() => void refetch()}
          organizationId={organizationId}
          summary={summary}
          titleId={titleId}
        />
        <LeadDecision
          lead={lead}
          leadId={leadId}
          neighbours={neighbours}
          onChanged={onChanged}
          onStep={(step) => {
            setHasStepped(true);
            topRef.current?.scrollIntoView({ block: "start" });
            onStep(step);
          }}
          organizationId={organizationId}
        />
      </div>
      <Presence>
        {lead === undefined || editing === null ? null : (
          <EditDetailsDialog
            lead={lead}
            onClose={() => setEditing(null)}
            opener={editing.opener}
            organizationId={organizationId}
          />
        )}
      </Presence>
    </Drawer>
  );
}

function OpenLeadContent({
  editRef,
  error,
  lead,
  leadId,
  onChanged,
  onClose,
  onEdit,
  onPickStatus,
  onRetry,
  organizationId,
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
        editRef={editRef}
        isLoading={error === null}
        lead={lead ?? summary}
        onClose={onClose}
        onEdit={onEdit}
        onPickStatus={onPickStatus}
        organizationId={organizationId}
        titleId={titleId}
      />

      {lead === undefined || isMissing(error) ? (
        <LeadPanelPlaceholder error={error} onRetry={onRetry} />
      ) : (
        <>
          <LeadWhy lead={lead} />
          {lead.sequence?.isRunning === true ? (
            <LeadSequence answers={answers} lead={lead} sender={sender} sequence={lead.sequence} />
          ) : (
            <LeadMessages
              answers={answers}
              changeLead={changeLead}
              lead={lead}
              openLead={openLead}
              sender={sender}
            />
          )}
          <LeadSignals lead={lead} />
          <LeadCompany lead={lead} />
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
