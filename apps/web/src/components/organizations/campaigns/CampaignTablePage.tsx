"use client";

import { routes } from "@huglead/shared/constants";
import type { CampaignListDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import type { ReactNode } from "react";
import { AppPage } from "../../shell/AppPage";
import { ProductGate } from "../product/ProductGate";
import { CampaignTable } from "./CampaignTable";
import { CampaignTableSkeleton } from "./CampaignTableSkeleton";
import { NewCampaignButton } from "./NewCampaignButton";

interface CampaignTablePageProps {
  failure: ReactNode;
  list: CampaignListDto | undefined;
  summaries: readonly SequenceSummaryDto[];
}

const TITLE = "Campaigns";

export function CampaignTablePage({ failure, list, summaries }: Readonly<CampaignTablePageProps>) {
  const frame = (content: ReactNode) => <AppPage title={TITLE}>{content}</AppPage>;

  return (
    <ProductGate frame={frame} skeleton={frame(<CampaignTableSkeleton />)}>
      {({ canManage, isLapsed, organizationId }) => (
        <AppPage
          action={
            list === undefined ? null : <NewCampaignButton nextPage={routes.organizationSequence} />
          }
          title={TITLE}
        >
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
