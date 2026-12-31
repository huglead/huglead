"use client";

import type { OnboardingStep } from "@huglead/shared/constants";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import {
  carriedWebsite,
  currentOnboardingStep,
  onboardingHref,
  onboardingQueryParams,
  readOnboardingStep,
  storedStepToOpen,
  type OnboardingFacts,
} from "../lib/onboarding-steps";
import { pushHref } from "../lib/push-href";
import { useOnboardingStepSaves } from "./useSaveOnboardingStep";

interface UseOnboardingStepOptions {
  facts: OnboardingFacts;
  onFollowed: (left: OnboardingStep) => void;
  organizationId: string;
  returnPath: string | null;
}

interface UseOnboardingStep {
  goTo: (step: OnboardingStep) => void;
  isLed: boolean;
  step: OnboardingStep;
  website: string | null;
}

interface FollowedStep {
  left: OnboardingStep | null;
  step: OnboardingStep;
}

export function useOnboardingStep({
  facts,
  onFollowed,
  organizationId,
  returnPath,
}: UseOnboardingStepOptions): UseOnboardingStep {
  const searchParams = useSearchParams();
  const stepInAddress = readOnboardingStep(searchParams.get(onboardingQueryParams.STEP));
  const websiteInAddress = searchParams.get(onboardingQueryParams.WEBSITE);
  const carried = carriedWebsite(searchParams, facts.product);
  const requested = carried === null ? stepInAddress : "website";
  const stored = facts.product?.onboardingStep ?? null;
  const { isSaving, savedStep } = useOnboardingStepSaves();
  const [known, setKnown] = useState(stored);
  const [isLed, setIsLed] = useState(true);
  const [followed, setFollowed] = useState<FollowedStep | null>(() => {
    const opened = carried === null ? storedStepToOpen(facts, requested) : null;
    return opened === null ? null : { left: null, step: opened };
  });
  const step = currentOnboardingStep(facts, followed?.step ?? requested);
  const website = step === "website" ? carried : null;

  if (!isSaving && stored !== known) {
    setKnown(stored);

    if (stored !== null && stored !== savedStep && currentOnboardingStep(facts, stored) !== step) {
      setIsLed(true);
      setFollowed({ left: step, step: stored });
    }
  } else if (followed !== null && requested === step) {
    setFollowed(null);
  }

  const reportFollowed = useEffectEvent(onFollowed);

  useEffect(() => {
    if (followed !== null && followed.left !== null) {
      reportFollowed(followed.left);
    }
  }, [followed]);

  useEffect(() => {
    if (stepInAddress !== step || websiteInAddress !== website) {
      const href = onboardingHref({ organizationId, returnPath, step, website });

      if (followed === null || followed.left === null) {
        window.history.replaceState(null, "", href);
      } else {
        pushHref(href);
      }
    }
  }, [followed, organizationId, returnPath, step, stepInAddress, website, websiteInAddress]);

  const goTo = useCallback(
    (next: OnboardingStep) => {
      setIsLed(false);
      setFollowed(null);
      pushHref(onboardingHref({ organizationId, returnPath, step: next }));
    },
    [organizationId, returnPath],
  );

  return { goTo, isLed, step, website };
}
