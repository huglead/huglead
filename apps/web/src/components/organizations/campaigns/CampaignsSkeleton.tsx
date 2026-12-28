import { cn } from "@huglead/ui";
import {
  CAMPAIGN_FACTS_CLASS,
  CAMPAIGN_ROW_CLASS,
  CAMPAIGN_TEXT_CLASS,
  campaignListClass,
} from "./campaign-row-styles";

const ROW_COUNT = 2;
const BAR = cn("skeleton max-w-full rounded-chip");

export function CampaignsSkeleton() {
  return (
    <ul aria-hidden="true" className={campaignListClass(true)}>
      {Array.from({ length: ROW_COUNT }, (_, index) => (
        <li className={CAMPAIGN_ROW_CLASS} key={index}>
          <span className={CAMPAIGN_TEXT_CLASS}>
            <span className="flex h-5 items-center">
              <span className={cn(BAR, "h-3.5 w-32")} />
            </span>
            <span className="flex h-4.5 items-center">
              <span className={cn(BAR, "h-3 w-64")} />
            </span>
          </span>
          <span className={CAMPAIGN_FACTS_CLASS}>
            <span className={cn(BAR, "h-5.5 w-14")} />
            <span className={cn(BAR, "h-3 w-12")} />
          </span>
          <span className={cn(BAR, "size-4 max-sm:col-start-2 max-sm:row-start-1")} />
        </li>
      ))}
    </ul>
  );
}
