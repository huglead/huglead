"use client";

import type { CampaignListDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import type { ReactNode } from "react";
import { AppPage } from "../../shell/AppPage";
import { ProductGate } from "../product/ProductGate";
import { CampaignTable } from "./CampaignTable";
import { CampaignTableSkeleton } from "./CampaignTableSkeleton";

interface CampaignTablePageProps {
  action: ReactNode;
  failure: ReactNode;
  list: CampaignListDto | undefined;
  summaries: readonly SequenceSummaryDto[];
}

const TITLE = "Campaigns";

export function CampaignTablePage({
  action,
  failure,
  list,
  summaries,
}: Readonly<CampaignTablePageProps>) {
  const frame = (content: ReactNode) => <AppPage title={TITLE}>{content}</AppPage>;

  return (
    <ProductGate frame={frame} skeleton={frame(<CampaignTableSkeleton />)}>
      {({ canManage, isLapsed, organizationId }) => (
        <AppPage action={action} title={TITLE}>
          {list === undefined ? (
            (failure ?? <CampaignTableSkeleton />)
          ) : (
            <CampaignTable
              canManage={canManage}
              isLapsed={isLapsed}
              key={organizationId}
              list={list}
              summaries={summaries}
            />
          )}
        </AppPage>
      )}
    </ProductGate>
  );
}
