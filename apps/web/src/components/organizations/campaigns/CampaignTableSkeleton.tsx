import { cn } from "@huglead/ui";
import {
  CAMPAIGN_CELLS_CLASS,
  CAMPAIGN_HEADING_CLASS,
  CAMPAIGN_STATUS_CLASS,
  CAMPAIGN_TABLE_CLASS,
  campaignTableRowClass,
} from "./campaign-table-styles";
import { CampaignTableHead } from "./CampaignTableHead";

const ROW_COUNT = 2;
const NUMBER_COUNT = 4;
const BAR = cn("skeleton max-w-full rounded-chip");

export function CampaignTableSkeleton() {
  return (
    <div aria-hidden="true" className={CAMPAIGN_TABLE_CLASS}>
      <CampaignTableHead />
      <ul>
        {Array.from({ length: ROW_COUNT }, (_, index) => (
          <li className={campaignTableRowClass(false)} key={index}>
            <span className={cn("block", CAMPAIGN_HEADING_CLASS)}>
              <span className="flex h-5 items-center">
                <span className={cn(BAR, "h-3.5 w-32")} />
              </span>
              <span className="mt-0.5 flex h-4.5 items-center">
                <span className={cn(BAR, "h-3 w-28")} />
              </span>
            </span>
            <span className={CAMPAIGN_STATUS_CLASS}>
              <span className={cn(BAR, "h-5.5 w-13")} />
            </span>
            <span className={CAMPAIGN_CELLS_CLASS}>
              {Array.from({ length: NUMBER_COUNT }, (_number, column) => (
                <span className={cn(BAR, "h-3 w-8 md:ml-auto")} key={column} />
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
