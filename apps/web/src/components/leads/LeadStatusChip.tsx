import type { LeadHeadDto } from "@huglead/shared/dtos";
import { Chip } from "@huglead/ui";
import { leadStatusColors, leadStatusLabels } from "../../lib/lead-labels";

interface LeadStatusChipProps {
  lead: Pick<LeadHeadDto, "status">;
}

export function LeadStatusChip({ lead: { status } }: Readonly<LeadStatusChipProps>) {
  return <Chip color={leadStatusColors[status]}>{leadStatusLabels[status]}</Chip>;
}
