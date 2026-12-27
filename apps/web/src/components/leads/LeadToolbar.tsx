import type { LeadsView } from "../../lib/leads-view";
import { LeadFilters } from "./LeadFilters";
import { LeadSearch } from "./LeadSearch";

interface LeadToolbarProps {
  onFilter: (change: Partial<Pick<LeadsView, "scores" | "sources" | "statuses">>) => void;
  onSearch: (search: string) => void;
  view: LeadsView;
}

export function LeadToolbar({ onFilter, onSearch, view }: Readonly<LeadToolbarProps>) {
  return (
    <div className="flex items-center gap-2">
      <LeadSearch onSearch={onSearch} search={view.search} />
      <LeadFilters onChange={onFilter} view={view} />
    </div>
  );
}
