"use client";

import { InfoHint } from "@huglead/ui";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { CompanyProfileForm } from "./CompanyProfileForm";
import { CompanyProfileSkeleton } from "./CompanyProfileSkeleton";

const PROFILE_INFO = (
  <InfoHint about="Company profile">
    Huglead scores new leads and writes new messages with this. After you change the description, it
    plans its searches again within about 10 minutes.
  </InfoHint>
);

export function CompanyProfilePage() {
  return (
    <ProductSettingsPage
      skeleton={<CompanyProfileSkeleton />}
      title="Company profile"
      titleInfo={PROFILE_INFO}
    >
      {(section) => <CompanyProfileForm {...section} />}
    </ProductSettingsPage>
  );
}
