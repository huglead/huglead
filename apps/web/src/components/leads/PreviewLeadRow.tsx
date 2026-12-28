"use client";

import type { LeadDetailsDto, PreviewLeadDto, SignalSource } from "@huglead/shared/dtos";
import { Chip, Text } from "@huglead/ui";
import { useChangeLead } from "../../hooks/useChangeLead";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { canReject } from "../../lib/changed-leads";
import { sourceNames } from "../../lib/lead-labels";
import { missingPositionAndCompany } from "../../lib/lead-position";
import { previewLeadSubtitle } from "../../lib/lead-preview";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusChip } from "./LeadStatusChip";
import { RejectButton } from "./RejectButton";
import { RejectionAnswer } from "./RejectionAnswer";
import { signalSourceIcons } from "./signal-source-icons";

interface PreviewLeadRowProps {
  lead: PreviewLeadDto;
  onChanged: (lead: LeadDetailsDto) => void;
  organizationId: string;
}

interface LeadSourceProps {
  source: SignalSource;
}

function LeadSource({ source }: Readonly<LeadSourceProps>) {
  const Icon = signalSourceIcons[source];
  const label = `from ${sourceNames[source]}`;

  return (
    <span aria-label={label} className="whitespace-nowrap" role="img" title={label}>
      {"\u00a0"}
      <Icon className="inline size-3.5 align-[-0.125em]" />
    </span>
  );
}

export function PreviewLeadRow({ lead, onChanged, organizationId }: Readonly<PreviewLeadRowProps>) {
  const { id, industry, name, signal, status, whyNow } = lead;
  const { keepFocus, ref } = useKeepFocus<HTMLLIElement>();
  const changeLead = useChangeLead({ leadId: id, onChanged, organizationId });
  const subtitle = previewLeadSubtitle(lead) || missingPositionAndCompany(lead);

  return (
    <li className="flex flex-col gap-2.5 py-4 outline-none" ref={ref} tabIndex={-1}>
      <div className="flex gap-3">
        <LeadPhoto className="size-9" lead={lead} />

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-start gap-3">
              <Text as="span" className="min-w-0 flex-1 text-card/5.5 font-medium wrap-anywhere">
                {name}
                {signal === null ? null : <LeadSource source={signal.source} />}
              </Text>
              {canReject(status) ? (
                <div className="-my-1.25 -mr-3 shrink-0">
                  <RejectButton changeLead={changeLead} name={name} onRejected={keepFocus} />
                </div>
              ) : (
                <LeadStatusChip lead={lead} />
              )}
            </div>
            <Text as="span" className="truncate text-fg-muted" title={subtitle}>
              {subtitle}
            </Text>
          </div>

          {whyNow === null ? null : <Text className="text-pretty wrap-anywhere">{whyNow}</Text>}

          {industry === null ? null : (
            <Chip className="max-w-full shrink self-start">
              <span className="truncate">{industry}</span>
            </Chip>
          )}
        </div>
      </div>

      {status === "rejected" ? (
        <RejectionAnswer changeLead={changeLead} lead={lead} onUndone={keepFocus} />
      ) : null}
    </li>
  );
}
