"use client";

import { InfoHint } from "@huglead/ui";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { SocialAccountsForm } from "./SocialAccountsForm";
import { SocialAccountsSkeleton } from "./SocialAccountsSkeleton";

const ACCOUNTS_INFO = (
  <InfoHint about="Social accounts">
    Removing an account stops its searches. The leads you have stay.
  </InfoHint>
);

export function SocialAccountsPage() {
  return (
    <ProductSettingsPage
      skeleton={<SocialAccountsSkeleton />}
      title="Social accounts"
      titleInfo={ACCOUNTS_INFO}
    >
      {(section) => <SocialAccountsForm {...section} />}
    </ProductSettingsPage>
  );
}
