import { BuildingOffice2Icon, NewspaperIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { EmptyState } from "../EmptyState";

interface NewsEmptyStateProps {
  isMarketUnknown: boolean;
  isOn: boolean;
  organizationSlug: string;
}

export function NewsEmptyState({
  isMarketUnknown,
  isOn,
  organizationSlug,
}: Readonly<NewsEmptyStateProps>) {
  return isMarketUnknown ? (
    <EmptyState
      action={
        <Button href={routes.organizationProfile(organizationSlug)}>Open company profile</Button>
      }
      body="Fill in your company profile, and news about your market shows up here."
      icon={BuildingOffice2Icon}
      title="Huglead doesn't know your market yet"
    />
  ) : (
    <EmptyState
      body={
        isOn
          ? "Huglead found nothing new about your market this week. Come back later today and it looks again."
          : "Turn on Social posts, and news about your market shows up here."
      }
      icon={NewspaperIcon}
      title="No news yet"
    />
  );
}
