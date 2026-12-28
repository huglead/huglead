"use client";

import { launchStage } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { redirect } from "next/navigation";
import { lazy, Suspense, useCallback, useRef } from "react";
import { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { useOnboardingStart, type OnboardingStart } from "../../hooks/useOnboardingStart";
import { useOrganizationPlanActivationPending } from "../../hooks/useOrganizationPlanActivationPending";
import { landingRoute } from "../../lib/landing-route";
import { BetaPopup } from "../beta/BetaPopup";
import { LivingRangeBackdrop } from "../living-range/LivingRangeBackdrop";
import { OnboardingErrorStep } from "./OnboardingErrorStep";
import { OnboardingSetupSkeleton } from "./OnboardingSetupSkeleton";
import { OnboardingTopBar } from "./OnboardingTopBar";

const OnboardingNewOrganization = lazy(() =>
  Promise.all([import("./OnboardingNewOrganization"), import("./OnboardingSetup")]).then(
    ([module]) => ({ default: module.OnboardingNewOrganization }),
  ),
);

const OnboardingSetup = lazy(() =>
  import("./OnboardingSetup").then((module) => ({ default: module.OnboardingSetup })),
);

const LOAD_ERROR =
  launchStage === "beta"
    ? "Check your connection and try again."
    : "Nothing has been charged. Check your connection and try again.";

interface OnboardingCheckoutProps {
  onRetryLoad: () => void;
  organization: OrganizationDto;
  returnPath: string | null;
  start: OnboardingStart;
}

function OnboardingCheckout({
  onRetryLoad,
  organization,
  returnPath,
  start,
}: Readonly<OnboardingCheckoutProps>) {
  const { isPending: activationPending } = useOrganizationPlanActivationPending(organization.id);
  const finishingActivation =
    launchStage === "paid" && activationPending && organization.accessState === "normal";

  if (!organization.onboardingRequired && !finishingActivation) {
    redirect(landingRoute(organization, returnPath));
  }

  return (
    <>
      <Suspense fallback={<OnboardingSetupSkeleton />}>
        <OnboardingSetup
          key={organization.id}
          onRetryLoad={onRetryLoad}
          organization={organization}
          returnPath={returnPath}
          start={start}
        />
      </Suspense>
      <BetaPopup organizationId={organization.id} />
    </>
  );
}

interface OnboardingContentProps {
  onRetryLoad: () => void;
}

function OnboardingContent({ onRetryLoad }: Readonly<OnboardingContentProps>) {
  const flow = useOnboardingFlow();
  const { returnPath } = flow;
  const organizationId = flow.status === "ready" ? flow.organization.id : null;
  const start = useOnboardingStart({ organizationId, returnPath });

  switch (flow.status) {
    case "failed":
      return (
        <OnboardingErrorStep
          description={LOAD_ERROR}
          heading="We couldn't prepare your account"
          onRetry={() => {
            onRetryLoad();
            flow.onRetry();
          }}
        />
      );
    case "new":
      return (
        <>
          <Suspense fallback={<OnboardingSetupSkeleton />}>
            <OnboardingNewOrganization current={flow.current} start={start} />
          </Suspense>
          <BetaPopup organizationId={flow.current.id} />
        </>
      );
    case "pending":
      return <OnboardingSetupSkeleton />;
    case "ready":
      return (
        <OnboardingCheckout
          onRetryLoad={onRetryLoad}
          organization={flow.organization}
          returnPath={returnPath}
          start={start}
        />
      );
  }
}

export function OnboardingFlow() {
  const contentRef = useRef<HTMLDivElement>(null);

  const handleRetryLoad = useCallback(() => {
    contentRef.current?.focus();
  }, []);

  return (
    <LivingRangeBackdrop step={null}>
      <div className="flex min-h-dvh shrink-0 flex-col overflow-x-clip">
        <OnboardingTopBar />

        <div className="flex flex-1 flex-col outline-none" ref={contentRef} tabIndex={-1}>
          <OnboardingContent onRetryLoad={handleRetryLoad} />
        </div>
      </div>
    </LivingRangeBackdrop>
  );
}
