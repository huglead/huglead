"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { useRouter } from "next/navigation";
import type { OnboardingStart } from "../../hooks/useOnboardingStart";
import { landingRoute } from "../../lib/landing-route";
import { onboardingProgress } from "../../lib/onboarding-progress";
import { onboardingStepsOf } from "../../lib/onboarding-steps";
import { OnboardingWebsiteStep } from "./OnboardingWebsiteStep";

interface OnboardingNewOrganizationProps {
  current: OrganizationDto;
  start: OnboardingStart;
}

export function OnboardingNewOrganization({
  current,
  start,
}: Readonly<OnboardingNewOrganizationProps>) {
  const router = useRouter();

  return (
    <OnboardingWebsiteStep
      back={{ label: "Back", onClick: () => router.push(landingRoute(current)) }}
      heading="Start a new organization"
      organizationId={null}
      product={null}
      progress={onboardingProgress("website", onboardingStepsOf(null))}
      start={start}
    />
  );
}
