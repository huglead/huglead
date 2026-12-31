"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import { useEffect, useRef, useState } from "react";
import type { OnboardingStart } from "../../hooks/useOnboardingStart";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import { websiteHost } from "../../lib/company-profile-form";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import { isReadingWebsite } from "../../lib/onboarding-steps";
import { OnboardingAnalyzing } from "./OnboardingAnalyzing";
import { OnboardingStepShell, type OnboardingStepBack } from "./OnboardingStepShell";
import { OnboardingWebsiteForm } from "./OnboardingWebsiteForm";

const DESCRIPTION =
  "Enter your company's website. We read it and write your company profile from it.";

interface OnboardingWebsiteStepProps {
  back?: OnboardingStepBack;
  carriedWebsite?: string | null;
  heading: string;
  onContinue?: () => void;
  organizationId: string | null;
  product: ProductDto | null;
  progress: OnboardingProgressState | null;
  start: OnboardingStart;
}

export function OnboardingWebsiteStep({
  back,
  carriedWebsite = null,
  heading,
  onContinue,
  organizationId,
  product,
  progress,
  start,
}: Readonly<OnboardingWebsiteStepProps>) {
  const savedWebsite = product?.website ?? "";
  const requestedWebsite = start.website ?? "";
  const knownWebsite =
    start.refusal === null ? savedWebsite || requestedWebsite : requestedWebsite || savedWebsite;
  const [text, setText] = useState(knownWebsite || (carriedWebsite ?? ""));
  const isBuilding = isReadingWebsite(product);
  const wasBuilding = useRef(isBuilding);
  const [filledInBefore] = useState(start.filledInAt);
  const isFilledIn = start.filledInAt !== null && start.filledInAt !== filledInBefore;
  const isAnalyzing = isBuilding || start.analyzing;

  useOnboardingStepViewed("website", organizationId);

  useEffect(() => {
    if (wasBuilding.current && !isBuilding && !isFilledIn) {
      onContinue?.();
    }

    wasBuilding.current = isBuilding;
  }, [isBuilding, isFilledIn, onContinue]);

  return (
    <OnboardingStepShell
      back={back}
      description={DESCRIPTION}
      heading={heading}
      progress={progress}
      scene={isAnalyzing ? "analyzing" : "website"}
      wide
    >
      {isAnalyzing ? (
        <OnboardingAnalyzing
          disabled={start.pending}
          onFillIn={() => start.fillIn()}
          website={isBuilding && savedWebsite !== "" ? websiteHost(savedWebsite) : text.trim()}
        />
      ) : (
        <OnboardingWebsiteForm
          onContinue={onContinue}
          onTextChange={(typed) => {
            setText(typed);
            start.setTypedWebsite(typed);
          }}
          organizationId={organizationId}
          product={product}
          start={start}
          text={text}
        />
      )}
    </OnboardingStepShell>
  );
}
