"use client";

import { notFound } from "next/navigation";
import { useDomains } from "../../../hooks/useDomains";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { AppPage } from "../../shell/AppPage";
import { DomainsDesk } from "./DomainsDesk";
import { DomainsSkeleton } from "./DomainsSkeleton";
import { MailboxesUnavailableEmptyState } from "./MailboxesUnavailableEmptyState";

export function DomainsPage() {
  const { id: organizationId } = useActiveOrganization();
  const {
    data: desk,
    isError,
    refetch,
  } = useDomains(organizationId, { enabled: true, isWatched: true });

  if (desk === undefined) {
    return (
      <AppPage capped title="Settings">
        {isError ? (
          <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
        ) : (
          <DomainsSkeleton />
        )}
      </AppPage>
    );
  }

  if (desk.status === "off") {
    notFound();
  }

  return (
    <AppPage capped title="Domains">
      {desk.status === "on" ? <DomainsDesk desk={desk} /> : <MailboxesUnavailableEmptyState />}
    </AppPage>
  );
}
