"use client";

import type { LeadDetailsDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { Chip, cn, Link } from "@huglead/ui";
import { useChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { canReject } from "../../lib/changed-leads";
import { signalLabel } from "../../lib/lead-labels";
import { isCompanyLead, leadPosition } from "../../lib/lead-position";
import { HumanDateText } from "../HumanDate";
import {
  LEAD_ACTION_CLASS,
  LEAD_ANSWER_CLASS,
  LEAD_COMPANY_CLASS,
  LEAD_CONTACT_CLASS,
  LEAD_FOUND_CLASS,
  LEAD_REASON_CLASS,
  LEAD_ROW_CLASS,
  LEAD_SCORE_CLASS,
} from "./lead-list-styles";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusChip } from "./LeadStatusChip";
import { RejectButton } from "./RejectButton";
import { RejectionAnswer } from "./RejectionAnswer";

interface LeadRowProps {
  href: string;
  lead: LeadSummaryDto;
  onChanged: (lead: LeadDetailsDto) => void;
  onOpen: (leadId: string) => void;
  organizationId: string;
}

const COLUMN_COUNT = 7;

function LeadReason({ lacksMessage, signal, signalCount, whyNow }: Readonly<LeadSummaryDto>) {
  const label = signal === null ? null : signalLabel(signal);

  return (
    <div className={LEAD_REASON_CLASS} role="cell">
      <span className="line-clamp-2 text-sm/5 wrap-anywhere text-fg md:line-clamp-1">
        {whyNow ?? label}
      </span>

      <span className="flex min-w-0 items-center gap-1.5 text-dense/4.75 text-fg-muted">
        {whyNow === null || label === null ? null : <span className="truncate">{label}</span>}
        {signalCount > 1 ? (
          <Chip>
            +{signalCount - 1}
            <span className="sr-only"> more signals</span>
          </Chip>
        ) : null}
        {lacksMessage ? <Chip>No message</Chip> : null}
      </span>
    </div>
  );
}

export function LeadRow({ href, lead, onChanged, onOpen, organizationId }: Readonly<LeadRowProps>) {
  const { company, foundAt, id, name, role, score, status } = lead;
  const isCompany = isCompanyLead(lead);
  const subtitle = role ?? (isCompany ? "Company" : null);
  const { keepFocus, ref } = useKeepFocus<HTMLDivElement>();
  const changeLead = useChangeLead({ leadId: id, onChanged, organizationId });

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
      <div className={LEAD_CONTACT_CLASS} role="cell">
        <LeadPhoto className="size-9" lead={lead} />
        <div className="flex min-w-0 flex-col">
          <Link
            className={cn(
              "truncate text-row/5.25 font-medium text-fg outline-none hover:no-underline md:text-sm/5",
              "after:absolute after:inset-0 focus-visible:after:outline-2",
              "focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
            )}
            href={href}
            onNavigate={(event) => {
              event.preventDefault();
              onOpen(id);
            }}
            prefetch={false}
            scroll={false}
          >
            {name}
          </Link>
          {subtitle === null ? null : (
            <span className="truncate text-dense/4.75 text-fg-muted">{subtitle}</span>
          )}
        </div>
      </div>

      <div className={LEAD_COMPANY_CLASS} role="cell">
        <span className={cn("truncate", leadPosition(lead) === role ? "max-md:hidden" : null)}>
          {isCompany ? null : company}
        </span>
      </div>

      <LeadReason {...lead} />

      <div className={LEAD_SCORE_CLASS} role="cell">
        <span className="md:sr-only">Score </span>
        {score}
      </div>

      <div className="flex justify-end md:justify-start" role="cell">
        <LeadStatusChip lead={lead} />
      </div>

      <div className={LEAD_FOUND_CLASS} role="cell">
        <HumanDateText format="short" value={foundAt} />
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
