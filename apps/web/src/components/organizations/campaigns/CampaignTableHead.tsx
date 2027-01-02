import { cn } from "@huglead/ui";
import { CAMPAIGN_COLUMNS_CLASS } from "./campaign-table-styles";

const NUMBER_COLUMNS = ["Leads", "Contacted", "Accepted", "Replied"];

export function CampaignTableHead() {
  return (
    <div
      aria-hidden="true"
      className={cn(
        CAMPAIGN_COLUMNS_CLASS,
        "h-10 rounded-t-panel border-b border-border bg-bg-elevated text-label/5 font-medium",
        "text-fg-muted max-md:hidden",
      )}
    >
      <span>Campaign</span>
      <span>Status</span>
      {NUMBER_COLUMNS.map((name) => (
        <span className="text-right" key={name}>
          {name}
        </span>
      ))}
    </div>
  );
}
