import { NewspaperIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { EmptyState } from "../EmptyState";

interface FreeContentEmptyStateProps {
  organizationSlug: string;
}

export function FreeContentEmptyState({ organizationSlug }: Readonly<FreeContentEmptyStateProps>) {
  return (
    <EmptyState
      action={<Button href={routes.organizationNews(organizationSlug)}>Pick a story</Button>}
      body="Pick a news story and Huglead writes a post for it."
      icon={NewspaperIcon}
      title="No posts yet"
    />
  );
}
