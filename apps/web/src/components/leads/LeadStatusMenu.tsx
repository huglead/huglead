"use client";

import {
  type LeadHeadDto,
  type SettableLeadStatus,
  SettableLeadStatusSchema,
} from "@huglead/shared/dtos";
import { ChipMenu, type ChipMenuProps, cn } from "@huglead/ui";
import { useState } from "react";
import { toast } from "sonner";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { getErrorMessage } from "../../lib/api-response";
import {
  leadStatusColors,
  leadStatusLabels,
  shownStatusOf,
  type StatusOfLead,
} from "../../lib/lead-labels";
import { LeadStatusChip } from "./LeadStatusChip";

interface LeadStatusMenuProps {
  align?: ChipMenuProps<SettableLeadStatus>["align"];
  changeLead: ChangeLead;
  lead: Pick<LeadHeadDto, "id" | "name"> & StatusOfLead;
  onPick: (leadId: string) => void;
  showsChevron?: boolean;
}

const OPTIONS = SettableLeadStatusSchema.options.map((value) => ({
  label: leadStatusLabels[value],
  value,
}));

export function LeadStatusMenu({
  align,
  changeLead: { change, statusOf },
  lead,
  onPick,
  showsChevron,
}: Readonly<LeadStatusMenuProps>) {
  const [picked, setPicked] = useState<SettableLeadStatus | null>(null);
  const current = SettableLeadStatusSchema.safeParse(lead.status);

  if (!current.success) {
    return <LeadStatusChip lead={lead} />;
  }

  const isSaving = picked !== null && statusOf("set_status") === "pending";
  const isInSequence = !isSaving && shownStatusOf(lead) === "in_sequence";
  const status = isSaving ? picked : current.data;
  const face = isInSequence ? "in_sequence" : status;

  return (
    <ChipMenu
      align={align}
      aria-label={`Status of ${lead.name}`}
      className={cn("z-10", isSaving ? "opacity-60" : "")}
      color={leadStatusColors[face]}
      onPick={(next) => {
        setPicked(next);
        onPick(lead.id);
        change(
          { status: next, type: "set_status" },
          {
            onError: (err) => {
              toast.error(getErrorMessage(err, "Couldn't change the status. Please try again."));
            },
          },
        );
      }}
      options={OPTIONS}
      showsChevron={showsChevron}
      value={isInSequence ? null : status}
    >
      <span className="sr-only">Status: </span>
      {leadStatusLabels[face]}
    </ChipMenu>
  );
}
