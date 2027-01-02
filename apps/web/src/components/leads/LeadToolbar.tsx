import type { LeadListDto } from "@huglead/shared/dtos";
import type { LeadsView } from "../../lib/leads-view";
import { LeadFilters } from "./LeadFilters";
import { LeadSearch } from "./LeadSearch";

interface LeadToolbarProps {
  campaigns: LeadListDto["campaigns"];
  hasSequences: boolean;
  onFilter: (
    change: Partial<Pick<LeadsView, "campaigns" | "scores" | "sources" | "statuses">>,
  ) => void;
  onSearch: (search: string) => void;
  view: LeadsView;
}

export function LeadToolbar({
  campaigns,
  hasSequences,
  onFilter,
  onSearch,
  view,
}: Readonly<LeadToolbarProps>) {
  return (
    <div className="flex items-center gap-2">
      <LeadSearch onSearch={onSearch} search={view.search} />
      <LeadFilters
        campaigns={campaigns}
        hasSequences={hasSequences}
        onChange={onFilter}
        view={view}
      />
    </div>
  );
}
