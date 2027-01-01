import { Chip } from "@huglead/ui";
import {
  leadStatusColors,
  leadStatusLabels,
  shownStatusOf,
  type StatusOfLead,
} from "../../lib/lead-labels";

interface LeadStatusChipProps {
  lead: StatusOfLead;
}

export function LeadStatusChip({ lead }: Readonly<LeadStatusChipProps>) {
  const status = shownStatusOf(lead);

  return <Chip color={leadStatusColors[status]}>{leadStatusLabels[status]}</Chip>;
}
