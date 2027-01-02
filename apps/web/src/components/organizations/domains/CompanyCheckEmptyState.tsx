"use client";

import { BuildingOffice2Icon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { useSessionUser } from "../../../hooks/useSessionUser";
import { EmptyState } from "../../EmptyState";

interface CompanyCheckEmptyStateProps {
  site: string;
}

export function CompanyCheckEmptyState({ site }: Readonly<CompanyCheckEmptyStateProps>) {
  const user = useSessionUser();

  return user === null ? null : (
    <EmptyState
      action={
        <Button color="neutral" href={routes.account} variant="outline">
          Change login email
        </Button>
      }
      body={
        `You log in with ${user.email}, but your website is ${site}. ` +
        "A person looks at it before you buy a domain. We'll email you when it's done."
      }
      icon={BuildingOffice2Icon}
      title="We need to check your company"
    />
  );
}
