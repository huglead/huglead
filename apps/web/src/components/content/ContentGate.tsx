"use client";

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { useContent } from "../../hooks/useContent";
import { offersContent } from "../../lib/organization-pages";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";

interface ContentGateProps {
  capped?: boolean;
  children: ReactNode;
  skeleton: ReactNode;
}

export function ContentGate({ capped, children, skeleton }: Readonly<ContentGateProps>) {
  const organization = useActiveOrganization();
  const { data: content, isError, refetch } = useContent(organization.id, { enabled: true });

  if (content === undefined) {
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

  if (!offersContent(organization, content)) {
    notFound();
  }

  return children;
}
