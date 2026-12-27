"use client";

import { InfoHint } from "@huglead/ui";
import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { SignalsForm } from "./SignalsForm";
import { SignalsSkeleton } from "./SignalsSkeleton";

const SIGNALS_INFO = (
  <InfoHint about="Signals">
    Changes start within a few minutes. Huglead follows news about companies that are hiring only
    while Job opening or Several openings is on.
  </InfoHint>
);

export function SignalsPage() {
  return (
    <ProductSettingsPage skeleton={<SignalsSkeleton />} title="Signals" titleInfo={SIGNALS_INFO}>
      {(section) => <SignalsForm {...section} />}
    </ProductSettingsPage>
  );
}
