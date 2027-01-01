"use client";

import { PencilSquareIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto, LeadHeadDto } from "@huglead/shared/dtos";
import { ActionHint, ButtonIcon, CloseButton, cn, Heading, Text } from "@huglead/ui";
import type { Ref } from "react";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { aiScoreLevel } from "../../lib/ai-score";
import type { ContactFormOpener } from "../../lib/contact-form";
import { canEditDetails } from "../../lib/lead-contact";
import { aiScoreLabels, type StatusOfLead } from "../../lib/lead-labels";
import { leadPosition } from "../../lib/lead-position";
import { oneLine } from "../../lib/one-line";
import { UNDER_SM } from "../landing/landing-media";
import { TruncatedLine } from "../TruncatedLine";
import { AiScore } from "./AiScore";
import { LeadContact } from "./LeadContact";
import { LeadFoundLine } from "./LeadFoundLine";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusMenu } from "./LeadStatusMenu";

interface LeadPanelHeaderProps {
  changeLead: ChangeLead;
  details: LeadDetailsDto | undefined;
  editRef: Ref<HTMLButtonElement>;
  isLoading: boolean;
  lead: (LeadHeadDto & StatusOfLead) | undefined;
  onClose: () => void;
  onEdit: (opener: ContactFormOpener) => void;
  onPickStatus: (leadId: string) => void;
  organizationId: string;
  titleId: string;
}

const BAR = cn("skeleton rounded-chip");
const FOUND_ROW = cn(
  "mx-4 mt-2 mb-5 flex min-h-8 items-center gap-x-1 gap-y-1.5 max-sm:flex-wrap",
  "sm:mx-5 sm:gap-x-3.5",
);
const SCORE_GROUP = cn("flex min-h-8 shrink-0 items-center gap-2.5 sm:gap-3.5");
const FOUND_LINE = cn("max-sm:basis-full sm:flex-1");

function FoundRowPlaceholder() {
  return (
    <div aria-hidden="true" className={FOUND_ROW}>
      <div className={SCORE_GROUP}>
        <span className={cn(BAR, "h-6 w-17")} />
        <span className={cn(BAR, "h-4 w-12")} />
      </div>
      <div className={cn(FOUND_LINE, "flex h-4.75 items-center")}>
        <span className={cn(BAR, "h-3.5 w-52")} />
      </div>
    </div>
  );
}

export function LeadPanelHeader({
  changeLead,
  details,
  editRef,
  isLoading,
  lead,
  onClose,
  onEdit,
  onPickStatus,
  organizationId,
  titleId,
}: Readonly<LeadPanelHeaderProps>) {
  const isNarrow = useMediaQuery(UNDER_SM);
  const position = lead === undefined ? null : leadPosition(lead);
  const hasSecondLine = position !== null || (lead === undefined && isLoading);
  const level = lead === undefined ? null : aiScoreLevel(lead.score);
  const contact =
    details === undefined ? null : (
      <LeadContact
        isNarrow={isNarrow}
        lead={details}
        onEdit={() => onEdit("slot")}
        organizationId={organizationId}
      />
    );

  return (
    <>
      <header
        className={cn(
          "z-20 flex items-start gap-3.5 bg-bg-dialog px-4 pt-4.5 pb-1.5 sm:px-5",
          "[@media(min-height:30rem)]:sticky [@media(min-height:30rem)]:top-0",
          "after:absolute after:inset-x-0 after:top-full after:h-2",
          "after:bg-linear-to-b after:from-bg-dialog after:to-transparent",
        )}
      >
        {lead !== undefined ? (
          <LeadPhoto className="size-12 text-base" lead={lead} />
        ) : isLoading ? (
          <span aria-hidden="true" className="skeleton size-12 shrink-0 rounded-full" />
        ) : null}
        <div className="min-w-0 flex-1 pt-px">
          <div className={cn("flex items-start gap-2", hasSecondLine ? "" : "min-h-11.5")}>
            <Heading
              className={cn("min-w-0 flex-1 text-lead/6", hasSecondLine ? "" : "self-center")}
              id={titleId}
              level={2}
            >
              {lead !== undefined ? (
                <TruncatedLine className="wrap-anywhere" lines={2} text={lead.name} />
              ) : (
                <span className={cn(isLoading ? "sr-only" : "")}>Lead</span>
              )}
              {lead === undefined && isLoading ? (
                <span aria-hidden="true" className="flex h-6 items-center">
                  <span className={cn(BAR, "h-4 w-40 max-w-full")} />
                </span>
              ) : null}
            </Heading>
            <div className="-my-1 -mr-1.5 flex h-8 shrink-0 items-center gap-0.5">
              {isNarrow ? null : contact}
              {details !== undefined && canEditDetails(details.contact) ? (
                <ButtonIcon
                  aria-haspopup="dialog"
                  aria-label="Edit details"
                  onClick={() => onEdit("pencil")}
                  ref={editRef}
                >
                  <PencilSquareIcon aria-hidden="true" />
                </ButtonIcon>
              ) : null}
              <CloseButton onClick={onClose} />
            </div>
          </div>
          {position !== null ? (
            <Text as="div" className="mt-0.5 text-fg-soft">
              <TruncatedLine hint={position.trim()} text={oneLine(position)} />
            </Text>
          ) : hasSecondLine ? (
            <span aria-hidden="true" className="mt-0.5 flex h-5 items-center">
              <span className={cn(BAR, "h-3.5 w-56 max-w-full")} />
            </span>
          ) : null}
        </div>
      </header>

      {lead === undefined || level === null ? (
        isLoading ? (
          <FoundRowPlaceholder />
        ) : null
      ) : (
        <div className={FOUND_ROW}>
          <div className={SCORE_GROUP}>
            <LeadStatusMenu
              align="start"
              changeLead={changeLead}
              lead={lead}
              onPick={onPickStatus}
              showsChevron
            />
            <ActionHint hint={aiScoreLabels[level]}>
              <AiScore score={lead.score} />
            </ActionHint>
          </div>
          {isNarrow ? contact : null}
          <LeadFoundLine className={FOUND_LINE} lead={lead} location={details?.location ?? null} />
        </div>
      )}
    </>
  );
}
