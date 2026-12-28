"use client";

import type { BillingAddressDto } from "@huglead/shared/dtos";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import { BillingAddressForm } from "./billing/BillingAddressForm";
import { OnboardingStepShell, type OnboardingStepBack } from "./OnboardingStepShell";

interface OnboardingAddressStepProps {
  address: BillingAddressDto | null;
  back?: OnboardingStepBack;
  notice: string | null;
  onSaved: () => void;
  organizationId: string;
  progress: OnboardingProgressState | null;
}

export function OnboardingAddressStep({
  address,
  back,
  notice,
  onSaved,
  organizationId,
  progress,
}: Readonly<OnboardingAddressStepProps>) {
  useOnboardingStepViewed("address", organizationId);

  return (
    <OnboardingStepShell
      back={back}
      description="We need it to work out your tax and to make your receipts."
      heading="Your billing address"
      notice={notice}
      progress={progress}
      scene="address"
    >
      <BillingAddressForm
        address={address}
        onSaved={onSaved}
        organizationId={organizationId}
        variant="continue"
      />
    </OnboardingStepShell>
  );
}
