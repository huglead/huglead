import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { CampaignDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import { CampaignName } from "../../CampaignName";

interface CampaignBreadcrumbProps {
  campaign: CampaignDto | null;
  isLoading: boolean;
  organizationSlug: string;
}

export function CampaignBreadcrumb({
  campaign,
  isLoading,
  organizationSlug,
}: Readonly<CampaignBreadcrumbProps>) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm/5">
      <Link
        className={cn(
          "-my-3 shrink-0 rounded-chip py-3 text-fg-soft hover:text-fg",
          "focus-visible:outline-2 focus-visible:outline-accent",
        )}
        href={routes.organizationCampaigns(organizationSlug)}
      >
        Campaigns
      </Link>
      {campaign === null && !isLoading ? null : (
        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-soft" />
      )}
      <CampaignName
        campaign={campaign}
        className="font-medium text-fg lg:max-w-96"
        isLoading={isLoading}
        skeletonClassName="h-5"
      />
    </nav>
  );
}
