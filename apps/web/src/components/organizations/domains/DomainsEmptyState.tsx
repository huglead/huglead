import { GlobeAltIcon } from "@heroicons/react/24/outline";
import type { DomainPurchase } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { EmptyState } from "../../EmptyState";

const NOTES: Readonly<Record<DomainPurchase, string | null>> = {
  admins_only: "An owner or admin can buy one.",
  open: null,
  used: "You already have the beta's one domain in another organization.",
};

interface DomainsEmptyStateProps {
  buyButton: ReactNode;
  purchase: DomainPurchase;
  site: string | null;
}

export function DomainsEmptyState({ buyButton, purchase, site }: Readonly<DomainsEmptyStateProps>) {
  const note = NOTES[purchase];

  return (
    <EmptyState
      action={
        note === null ? buyButton : <Text className="text-row/5.25 text-fg-soft">{note}</Text>
      }
      body={`Emails go out from a separate domain, so complaints don't hurt ${site ?? "your website"}.`}
      icon={GlobeAltIcon}
      title="No domains yet"
    />
  );
}
