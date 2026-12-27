"use client";

import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { CompetitorsForm } from "./CompetitorsForm";
import { CompetitorsSkeleton } from "./CompetitorsSkeleton";
import { CompetitorsTitleInfo } from "./CompetitorsTitleInfo";

export function CompetitorsPage() {
  return (
    <ProductSettingsPage
      skeleton={<CompetitorsSkeleton />}
      title="Competitors"
      titleInfo={<CompetitorsTitleInfo />}
    >
      {(section) => <CompetitorsForm {...section} />}
    </ProductSettingsPage>
  );
}
