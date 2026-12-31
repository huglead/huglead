"use client";

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { useContent } from "../../hooks/useContent";
import type { ActiveContent } from "../../lib/content-accounts";
import { hasFullAccess } from "../../lib/organization-pages";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";

interface ContentGateProps {
  capped?: boolean;
  children: (content: ActiveContent) => ReactNode;
  isWaiting?: boolean;
  skeleton: ReactNode;
}

export function ContentGate({
  capped,
  children,
  isWaiting = false,
  skeleton,
}: Readonly<ContentGateProps>) {
  const organization = useActiveOrganization();
  const isOpen = hasFullAccess(organization);
  const { data: content, isError, refetch } = useContent(organization.id, { enabled: isOpen });

  if (!isOpen || content?.status === "off") {
    notFound();
  }

  if (content === undefined || isWaiting) {
    return (
      <AppPage capped={capped} title={organization.name}>
        {isError ? (
          <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />
        ) : (
          skeleton
        )}
      </AppPage>
    );
  }

  return children(content);
}
