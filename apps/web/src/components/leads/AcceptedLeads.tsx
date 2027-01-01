"use client";

import { CheckIcon } from "@heroicons/react/24/outline";
import { Button, Text } from "@huglead/ui";
import { useAfterPageData } from "../../hooks/useAfterPageData";
import { useSending } from "../../hooks/useSending";
import { hasFullAccess } from "../../lib/organization-pages";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";

interface AcceptedLeadsProps {
  onOpenLead: (leadId: string) => void;
}

export function AcceptedLeads({ onOpenLead }: Readonly<AcceptedLeadsProps>) {
  const organization = useActiveOrganization();
  const isAfterPageData = useAfterPageData();
  const { data: sending } = useSending(organization.id, {
    enabled: isAfterPageData && hasFullAccess(organization),
  });

  if (sending?.status !== "on" || sending.accepted.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label="Accepted connection requests"
      className="mb-3.5 rounded-note bg-accent-wash py-1.5 pr-1.5 pl-3.5 text-accent-ink"
    >
      {sending.accepted.map(({ leadId, name }) => (
        <li className="flex items-center gap-2.75" key={leadId}>
          <CheckIcon aria-hidden="true" className="size-4.75 shrink-0" />
          <Text className="min-w-0 flex-1 text-pretty wrap-anywhere text-current">
            <strong className="font-semibold">{name}</strong> accepted your request.
          </Text>
          <Button
            aria-label={`Write to them: ${name}`}
            onClick={() => onOpenLead(leadId)}
            size="sm"
            variant="plain"
          >
            Write to them
          </Button>
        </li>
      ))}
    </ul>
  );
}
