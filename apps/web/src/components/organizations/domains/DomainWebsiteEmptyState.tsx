import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { EmptyState } from "../../EmptyState";

interface DomainWebsiteEmptyStateProps {
  organizationSlug: string;
}

export function DomainWebsiteEmptyState({
  organizationSlug,
}: Readonly<DomainWebsiteEmptyStateProps>) {
  return (
    <EmptyState
      action={<Button href={routes.organizationProfile(organizationSlug)}>Company profile</Button>}
      icon={GlobeAltIcon}
      title="We need your website first"
    />
  );
}
