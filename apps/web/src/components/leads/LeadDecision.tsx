"use client";

import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";
import { type LeadRef, useChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { canReject } from "../../lib/changed-leads";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";
import { LeadStepper } from "./LeadStepper";
import { RejectButton } from "./RejectButton";
import { RejectionAnswer } from "./RejectionAnswer";
import { UndoRejectionButton } from "./UndoRejectionButton";

interface LeadDecisionProps extends LeadRef {
  lead: LeadDetailsDto | undefined;
  neighbours: LeadNeighbours;
  onStep: (step: LeadStep) => void;
}

interface DecidedLeadProps extends LeadRef {
  lead: LeadDetailsDto;
}

interface DecisionButtonProps extends DecidedLeadProps {
  onDecided: () => void;
}

function RejectionReasons({ lead, ...leadRef }: Readonly<DecidedLeadProps>) {
  const changeLead = useChangeLead(leadRef);

  return (
    <div className="mb-2">
      <RejectionAnswer changeLead={changeLead} lead={lead} />
    </div>
  );
}

function DecisionButton({
  lead: { name, status },
  onDecided,
  ...leadRef
}: Readonly<DecisionButtonProps>) {
  const changeLead = useChangeLead(leadRef);

  if (status === "rejected") {
    return <UndoRejectionButton changeLead={changeLead} onUndone={onDecided} size="md" />;
  }

  return canReject(status) ? (
    <RejectButton changeLead={changeLead} name={name} onRejected={onDecided} size="md" />
  ) : null;
}

export function LeadDecision({
  lead,
  neighbours,
  onStep,
  ...leadRef
}: Readonly<LeadDecisionProps>) {
  const { keepFocus, ref } = useKeepFocus<HTMLElement>();

  return (
    <footer
      className={cn(
        "sticky bottom-0 z-10 mt-auto border-t border-border bg-bg-dialog px-4 pt-3 outline-none",
        "pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5",
      )}
      ref={ref}
      tabIndex={-1}
    >
      {lead?.status === "rejected" ? (
        <RejectionReasons key={lead.id} lead={lead} {...leadRef} />
      ) : null}
      <div className="flex items-center justify-between">
        <LeadStepper neighbours={neighbours} onStep={onStep} />
        {lead === undefined ? null : (
          <div className="-mr-3.5 flex">
            <DecisionButton key={lead.id} lead={lead} onDecided={keepFocus} {...leadRef} />
          </div>
        )}
      </div>
    </footer>
  );
}
