"use client";

import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { KeywordsForm } from "./KeywordsForm";
import { KeywordsSkeleton } from "./KeywordsSkeleton";

export function KeywordsPage() {
  return (
    <ProductSettingsPage skeleton={<KeywordsSkeleton />} title="Keywords">
      {(section) => <KeywordsForm {...section} />}
    </ProductSettingsPage>
  );
}
