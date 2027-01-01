"use client";

import { ArrowLeftIcon, HandRaisedIcon } from "@heroicons/react/24/outline";
import type { LeadInSequenceDto, SequenceDto, SequencePersonDto } from "@huglead/shared/dtos";
import { Button, ButtonIcon, Chip, cn, useDismissable } from "@huglead/ui";
import { useEffect, useRef, useState } from "react";
import type { LeadOfSequence } from "../../../hooks/useLeadInSequence";
import { useStopSequence } from "../../../hooks/useStopSequence";
import {
  EVERYBODY,
  outcomeNames,
  placeOfLead,
  type PeoplePlace,
} from "../../../lib/sequence-people";
import { LeadPhoto } from "../../leads/LeadPhoto";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { CanvasPanel } from "./CanvasPanel";
import { LeadHistory } from "./LeadHistory";
import { PeopleSkeleton } from "./PeopleSkeleton";

interface LeadInSequencePanelProps {
  isError: boolean;
  lead: LeadInSequenceDto | null;
  leadOfSequence: LeadOfSequence;
  onBack: (place: PeoplePlace) => void;
  onClose: () => void;
  onRetry: () => void;
  sequence: SequenceDto;
}

interface LeadHeadProps {
  lead: LeadInSequenceDto;
}

function positionOf({ company, role }: SequencePersonDto): string {
  return [role, company].filter((part) => part !== null).join(", ");
}

function LeadHead({ lead: { lead: person, outcome } }: Readonly<LeadHeadProps>) {
  return (
    <>
      <LeadPhoto className="size-9" lead={person} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span aria-level={2} className="truncate text-sm/5 font-semibold" role="heading">
            {person.name}
          </span>
          {outcome === null ? null : (
            <span className="-my-0.5 flex shrink-0">
              <Chip color={outcome === "replied" ? "success" : "neutral"}>
                {outcomeNames[outcome]}
              </Chip>
            </span>
          )}
        </span>
        <span className="block truncate text-dense/4.5 text-fg-muted">{positionOf(person)}</span>
      </span>
    </>
  );
}

export function LeadInSequencePanel({
  isError,
  lead,
  leadOfSequence,
  onBack,
  onClose,
  onRetry,
  sequence,
}: Readonly<LeadInSequencePanelProps>) {
  const panelRef = useRef<HTMLElement>(null);
  const [isPostOpen, setIsPostOpen] = useState(false);
  const stop = useStopSequence(leadOfSequence);
  const back = () => onBack(lead === null ? EVERYBODY : placeOfLead(lead));
  const togglePost = () => setIsPostOpen(!isPostOpen);
  const focusPanel = () => panelRef.current?.focus({ preventScroll: true });

  useDismissable(true, back, undefined, { closeOnOutsideClick: false });
  useEffect(focusPanel, []);

  return (
    <CanvasPanel
      footer={
        lead?.outcome === null ? (
          <Button
            color="neutral"
            disabled={stop.isPending}
            onClick={() => stop.mutate(true, { onSuccess: focusPanel })}
            variant="outline"
          >
            <HandRaisedIcon aria-hidden="true" />
            Stop for this lead
          </Button>
        ) : null
      }
      header={
        <>
          <ButtonIcon aria-label="Back to the list" className="-ml-1.5" onClick={back} size="sm">
            <ArrowLeftIcon aria-hidden="true" />
          </ButtonIcon>
          {lead === null ? (
            <span aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-3">
              <span className="skeleton size-9 shrink-0 rounded-full" />
              <span className="skeleton block h-3.5 w-30 rounded-chip" />
            </span>
          ) : lead.signal === null ? (
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <LeadHead lead={lead} />
            </div>
          ) : (
            <Button
              aria-expanded={isPostOpen}
              className={cn("-my-1 min-w-0 flex-1 gap-3 rounded-control-sm py-1")}
              color="strong"
              onClick={togglePost}
              variant="bare"
            >
              <LeadHead lead={lead} />
            </Button>
          )}
        </>
      }
      isTall
      label={lead?.lead.name ?? "Lead"}
      onClose={onClose}
      ref={panelRef}
    >
      {lead === null ? (
        isError ? (
          <LoadErrorRetry message="We couldn't load this lead." onRetry={onRetry} />
        ) : (
          <PeopleSkeleton />
        )
      ) : (
        <LeadHistory
          isPostOpen={isPostOpen}
          lead={lead}
          onTogglePost={togglePost}
          sequence={sequence}
        />
      )}
    </CanvasPanel>
  );
}
