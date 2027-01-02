"use client";

import type { LeadDetailsDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { ActionHint, Chip, cn, Link, type LinkProps } from "@huglead/ui";
import { useChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { aiScoreLabel, aiScoreLevel } from "../../lib/ai-score";
import { canReject } from "../../lib/changed-leads";
import { shortSignalLabels } from "../../lib/lead-labels";
import { isCompanyLead, missingPosition, missingPositionAndCompany } from "../../lib/lead-position";
import { HumanDateText } from "../HumanDate";
import { OrganizationTile } from "../OrganizationTile";
import { signalKindIcons } from "../signals/signal-icons";
import { AiScore } from "./AiScore";
import {
  LEAD_ACTION_CLASS,
  LEAD_ANSWER_CLASS,
  LEAD_CAMPAIGN_CLASS,
  LEAD_COMPANY_CLASS,
  LEAD_CONTACT_CLASS,
  LEAD_MISSING_CLASS,
  LEAD_NARROW_CLASS,
  LEAD_ROW_CLASS,
  LEAD_SCORE_CLASS,
  LEAD_SIGNAL_CLASS,
  LEAD_SIGNAL_KIND_CLASS,
  LEAD_SIGNAL_WHY_CLASS,
  LEAD_STATUS_CLASS,
  LEAD_WIDE_CLASS,
} from "./lead-list-styles";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusMenu } from "./LeadStatusMenu";
import { RejectButton } from "./RejectButton";
import { RejectionAnswer } from "./RejectionAnswer";
import { SourceIcon } from "./SourceIcon";

interface LeadRowProps {
  hasSequences: boolean;
  href: string;
  lead: LeadSummaryDto;
  onChanged: (lead: LeadDetailsDto) => void;
  onOpen: (leadId: string) => void;
  onPickStatus: (leadId: string) => void;
  organizationId: string;
  showsCampaign: boolean;
}

interface LeadCellProps {
  lead: LeadSummaryDto;
}

interface LeadSignalProps extends LeadCellProps {
  showsCampaign: boolean;
}

interface LeadContactProps extends LeadCellProps {
  openLink: Pick<LinkProps, "href" | "onNavigate" | "prefetch" | "scroll">;
}

const COLUMN_COUNT = 6;
const NO_COMPANY = "No company found";

function LeadPosition({ lead }: Readonly<LeadCellProps>) {
  const { company, role } = lead;
  const lacksBoth = role === null && company === null;

  return (
    <div className="flex min-w-0 gap-1 text-dense/4.75 text-fg-soft">
      <span
        className={cn(
          role === null ? LEAD_MISSING_CLASS : "truncate",
          lacksBoth ? LEAD_WIDE_CLASS : "",
        )}
      >
        {role ?? missingPosition(lead)}
      </span>
      {lacksBoth ? (
        <span className={cn(LEAD_MISSING_CLASS, LEAD_NARROW_CLASS)}>
          {missingPositionAndCompany(lead)}
        </span>
      ) : null}
      {lacksBoth || isCompanyLead(lead) ? null : (
        <span
          className={cn(
            "shrink-0",
            company === null ? LEAD_MISSING_CLASS : "max-w-1/2 truncate",
            LEAD_NARROW_CLASS,
          )}
        >
          · {company ?? NO_COMPANY}
        </span>
      )}
    </div>
  );
}

function LeadContact({ lead, openLink }: Readonly<LeadContactProps>) {
  const { foundAt, name, signal } = lead;

  return (
    <div className={LEAD_CONTACT_CLASS} role="cell">
      <LeadPhoto className="size-9" lead={lead} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-center gap-1.5">
          <Link
            className={cn(
              "truncate text-sm/5 font-medium text-fg outline-none hover:no-underline",
              "after:absolute after:inset-0 focus-visible:after:outline-2",
              "focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
            )}
            {...openLink}
          >
            {name}
          </Link>
          {signal === null ? null : <SourceIcon source={signal.source} />}
          <span className="shrink-0 text-dense/4.75 text-fg-muted">
            <HumanDateText format="past" value={foundAt} />
          </span>
        </div>
        <LeadPosition lead={lead} />
      </div>
    </div>
  );
}

function LeadCompany({ lead }: Readonly<LeadCellProps>) {
  const { company, companyLogoUrl } = lead;

  return (
    <div className={cn(LEAD_COMPANY_CLASS, isCompanyLead(lead) ? "max-md:hidden" : "")} role="cell">
      {company === null ? (
        <span className={LEAD_MISSING_CLASS}>{NO_COMPANY}</span>
      ) : (
        <>
          <OrganizationTile className="size-5 text-kbd" logoUrl={companyLogoUrl} name={company} />
          <span className="truncate">{company}</span>
        </>
      )}
    </div>
  );
}

function LeadSignal({ lead, showsCampaign }: Readonly<LeadSignalProps>) {
  const { campaign, lacksMessage, signal, signalCount, whyNow } = lead;
  const Icon = signal === null ? null : signalKindIcons[signal.kind];
  const others = signalCount - 1;

  return (
    <div className={cn(LEAD_SIGNAL_CLASS, showsCampaign ? "gap-y-1" : "")} role="cell">
      {signal === null || Icon === null ? null : (
        <span className={LEAD_SIGNAL_KIND_CLASS}>
          <Icon className="size-4 shrink-0 text-fg-muted" />
          <span className="truncate font-medium text-fg">{shortSignalLabels[signal.kind]}</span>
        </span>
      )}
      {showsCampaign ? (
        <Chip className={LEAD_CAMPAIGN_CLASS}>
          <span className="truncate">{campaign.name}</span>
        </Chip>
      ) : null}
      <span className={LEAD_SIGNAL_WHY_CLASS}>
        {whyNow === null ? null : (
          <span className="truncate text-fg-soft">
            {signal === null ? null : <span className="@max-lead-line:hidden">· </span>}
            {whyNow}
          </span>
        )}
        {others > 0 ? (
          <Chip>
            +{others} {others === 1 ? "signal" : "signals"}
          </Chip>
        ) : null}
        {lacksMessage ? <Chip>No message</Chip> : null}
      </span>
    </div>
  );
}

export function LeadRow({
  hasSequences,
  href,
  lead,
  onChanged,
  onOpen,
  onPickStatus,
  organizationId,
  showsCampaign,
}: Readonly<LeadRowProps>) {
  const { id, name, score, status } = lead;
  const { keepFocus, ref } = useKeepFocus<HTMLDivElement>();
  const changeLead = useChangeLead({ leadId: id, onChanged, organizationId });
  const openLink: LeadContactProps["openLink"] = {
    href,
    onNavigate: (event) => {
      event.preventDefault();
      onOpen(id);
    },
    prefetch: false,
    scroll: false,
  };

  return (
    <div
      className={cn(
        LEAD_ROW_CLASS,
        "transition-colors duration-150 outline-none hover:bg-bg-elevated",
      )}
      ref={ref}
      role="row"
      tabIndex={-1}
    >
      <LeadContact lead={lead} openLink={openLink} />
      <LeadCompany lead={lead} />
      <LeadSignal lead={lead} showsCampaign={showsCampaign} />

      <div className={LEAD_SCORE_CLASS} role="cell">
        <span
          aria-hidden="true"
          className={cn("md:hidden", hasSequences ? "@max-[24.5rem]:hidden" : "")}
        >
          AI score
        </span>
        <Link className="relative z-10 flex" tabIndex={-1} {...openLink}>
          <ActionHint hint={aiScoreLabel(aiScoreLevel(score))}>
            <AiScore score={score} />
          </ActionHint>
        </Link>
      </div>

      <div className={LEAD_STATUS_CLASS} role="cell">
        <LeadStatusMenu changeLead={changeLead} lead={lead} onPick={onPickStatus} />
      </div>

      <div className={LEAD_ACTION_CLASS} role="cell">
        {canReject(status) ? (
          <RejectButton changeLead={changeLead} name={name} onRejected={keepFocus} />
        ) : null}
      </div>

      {status === "rejected" ? (
        <div aria-colspan={COLUMN_COUNT} className={LEAD_ANSWER_CLASS} role="cell">
          <RejectionAnswer changeLead={changeLead} lead={lead} onUndone={keepFocus} />
        </div>
      ) : null}
    </div>
  );
}
