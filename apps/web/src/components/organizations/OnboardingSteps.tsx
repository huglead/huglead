"use client";

import { launchStage, type OnboardingStep } from "@huglead/shared/constants";
import type { BillingAddressDto, OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useStopCustomer } from "../../hooks/useCustomerJob";
import { useFillsInCustomer } from "../../hooks/useFillsInCustomer";
import { useKeywordIdeas } from "../../hooks/useKeywordIdeas";
import { useOnboardingForms } from "../../hooks/useOnboardingForms";
import type { OnboardingStart } from "../../hooks/useOnboardingStart";
import { useOnboardingStep } from "../../hooks/useOnboardingStep";
import { useRefreshOrganizations } from "../../hooks/useOrganizations";
import { useStartBeta } from "../../hooks/useStartBeta";
import { useStartPreview } from "../../hooks/useStartPreview";
import { useTargetingDraft } from "../../hooks/useTargetingDraft";
import { getErrorMessage } from "../../lib/api-response";
import { onboardingProgress } from "../../lib/onboarding-progress";
import {
  hasPreview,
  isProfileFromWebsite,
  isWritingCustomer,
  onboardingStepsOf,
  stepAfter,
  stepBefore,
} from "../../lib/onboarding-steps";
import { SEARCH_NOT_STARTED, searchStartProblem } from "../../lib/search-start";
import { stepHeadingId } from "./onboarding-step.constant";
import { OnboardingAccountsStep } from "./OnboardingAccountsStep";
import { OnboardingAddressStep } from "./OnboardingAddressStep";
import { OnboardingCompaniesStep } from "./OnboardingCompaniesStep";
import { OnboardingCompetitorsStep } from "./OnboardingCompetitorsStep";
import { OnboardingCustomerStep } from "./OnboardingCustomerStep";
import { OnboardingExclusionsStep } from "./OnboardingExclusionsStep";
import { OnboardingGoalsStep } from "./OnboardingGoalsStep";
import { OnboardingKeywordsStep } from "./OnboardingKeywordsStep";
import { OnboardingLeadsStep } from "./OnboardingLeadsStep";
import { OnboardingPaymentStep } from "./OnboardingPaymentStep";
import { OnboardingProfileStep } from "./OnboardingProfileStep";
import { OnboardingReviewStep } from "./OnboardingReviewStep";
import { OnboardingSignalsStep } from "./OnboardingSignalsStep";
import { OnboardingTitlesStep } from "./OnboardingTitlesStep";
import { OnboardingWebsiteStep } from "./OnboardingWebsiteStep";

const NO_PREVIEW = "Huglead starts looking for your leads after you subscribe.";
const LEFT_UNSAVED =
  "The setup moved on, but what you changed isn't saved yet. Go back to save it.";

interface EditedForm {
  isEdited: boolean;
}

interface RefusedPreview {
  hadPreview: boolean;
  step: OnboardingStep;
}

interface OnboardingStepsProps {
  address: BillingAddressDto | null;
  onActivationPending: () => void;
  organization: OrganizationDto;
  product: ProductDto | null;
  returnPath: string | null;
  start: OnboardingStart;
}

export function OnboardingSteps({
  address,
  onActivationPending,
  organization,
  product,
  returnPath,
  start,
}: Readonly<OnboardingStepsProps>) {
  const { id: organizationId } = organization;
  const [unreadWebsite, setUnreadWebsite] = useState<string | null>(null);
  const [refusedOn, setRefusedOn] = useState<RefusedPreview | null>(null);
  const { fillIn, fillsInCustomer } = useFillsInCustomer(product);
  const facts = useMemo(
    () => ({ fillsInCustomer, hasAddress: address !== null, product }),
    [address, fillsInCustomer, product],
  );
  const targeting = useTargetingDraft({ organizationId, product });
  const { accounts, goals, profile } = useOnboardingForms({ organizationId, product });
  const refreshOrganizations = useRefreshOrganizations();
  const productName = product?.name;
  const knownName = useRef(productName);

  useEffect(() => {
    if (knownName.current !== productName) {
      knownName.current = productName;
      refreshOrganizations();
    }
  }, [productName, refreshOrganizations]);

  const handleFollowed = (left: OnboardingStep) => {
    refreshOrganizations();

    const forms: Partial<Record<OnboardingStep, EditedForm>> = { accounts, goals, profile };

    if ((forms[left] ?? targeting).isEdited) {
      toast.message(LEFT_UNSAVED, { id: LEFT_UNSAVED });
    }
  };

  const { goTo, isLed, step, website } = useOnboardingStep({
    facts,
    onFollowed: handleFollowed,
    organizationId,
    returnPath,
  });
  const shownStep = useRef(step);

  useEffect(() => {
    if (shownStep.current !== step) {
      shownStep.current = step;

      if (document.activeElement === document.body) {
        document.getElementById(stepHeadingId)?.focus({ preventScroll: true });
      }
    }
  }, [step]);

  const progress = onboardingProgress(step, onboardingStepsOf(product));
  const previous = stepBefore(step, product);
  const ideas = useKeywordIdeas(organizationId);
  const { mutate: stopCustomer } = useStopCustomer(organizationId);
  const { isPending: isStartingPreview, mutate: startPreview } = useStartPreview(organizationId);
  const betaStart = useStartBeta(organizationId);
  const isLeftRunning =
    step !== "customer" && product?.onboardingStep !== "customer" && isWritingCustomer(product);

  useEffect(() => {
    if (isLeftRunning) {
      stopCustomer();
    }
  }, [isLeftRunning, stopCustomer]);

  const handleBack = () => {
    betaStart.reset();

    if (previous !== null) {
      goTo(previous);
    }
  };

  const handleNext = () => goTo(stepAfter(step, facts));

  const handleNoPreview = () => {
    const next = stepAfter("leads", facts);
    setRefusedOn({ hadPreview: hasPreview(product), step: next });
    goTo(next);
  };

  const handleStartPreview = () => {
    startPreview(undefined, {
      onError: (err) => {
        if (step === "review") {
          handleNoPreview();
        } else {
          toast.error(getErrorMessage(err, "Couldn't start the search. Please try again."));
        }
      },
      onSuccess: ({ status }) => {
        if (status === "refused") {
          handleNoPreview();
        } else {
          setRefusedOn(null);

          if (step !== "leads") {
            goTo("leads");
          }
        }
      },
    });
  };

  const handleReviewed = () => {
    if (launchStage === "beta") {
      betaStart.mutate();
    } else if (hasPreview(product)) {
      handleNext();
    } else {
      handleStartPreview();
    }
  };

  const isRefused = step === refusedOn?.step && hasPreview(product) === refusedOn.hadPreview;
  const notice = isRefused ? NO_PREVIEW : null;

  const isStartingBeta = betaStart.isPending || betaStart.data?.status === "started";
  const answeredProblem = betaStart.data === undefined ? null : searchStartProblem(betaStart.data);
  const startProblem = betaStart.isError ? SEARCH_NOT_STARTED : answeredProblem;

  const handleWebsiteRead = () => {
    setUnreadWebsite(product?.description === null ? product.website : null);
    handleNext();
  };

  const targetingStep = {
    ideas,
    onBack: previous === null ? null : handleBack,
    onSaved: handleNext,
    organizationId,
    product,
    progress,
    targeting,
  };

  switch (step) {
    case "website":
      return (
        <OnboardingWebsiteStep
          carriedWebsite={website}
          heading={start.isAdditional ? "Start a new organization" : "Start with your website"}
          onContinue={handleWebsiteRead}
          organizationId={organizationId}
          product={product}
          progress={progress}
          start={start}
        />
      );
    case "profile":
      return (
        <OnboardingProfileStep
          before={profile.before}
          form={profile.form}
          isFromWebsite={product !== null && isProfileFromWebsite(product)}
          isPrefilled={product?.description != null}
          onBack={handleBack}
          onSaved={() => {
            profile.takeSaved();
            handleNext();
          }}
          organizationId={organizationId}
          progress={progress}
          unreadWebsite={product?.description === null ? unreadWebsite : null}
        />
      );
    case "accounts":
      return (
        <OnboardingAccountsStep
          before={accounts.before}
          form={accounts.form}
          onBack={handleBack}
          onSaved={() => {
            accounts.takeSaved();
            handleNext();
          }}
          organizationId={organizationId}
          progress={progress}
        />
      );
    case "goals":
      return (
        <OnboardingGoalsStep
          before={goals.before}
          form={goals.form}
          onBack={handleBack}
          onSaved={() => {
            goals.takeSaved();
            handleNext();
          }}
          organizationId={organizationId}
          progress={progress}
        />
      );
    case "customer":
      return (
        <OnboardingCustomerStep
          isAskedFor={!isLed}
          onBack={handleBack}
          onFillIn={fillIn}
          organizationId={organizationId}
          product={product}
          progress={progress}
        />
      );
    case "titles":
      return <OnboardingTitlesStep {...targetingStep} />;
    case "companies":
      return <OnboardingCompaniesStep {...targetingStep} />;
    case "exclusions":
      return <OnboardingExclusionsStep {...targetingStep} />;
    case "signals":
      return <OnboardingSignalsStep {...targetingStep} />;
    case "keywords":
      return <OnboardingKeywordsStep {...targetingStep} />;
    case "competitors":
      return <OnboardingCompetitorsStep {...targetingStep} />;
    case "review":
      return (
        <OnboardingReviewStep
          {...targetingStep}
          isStarting={isStartingPreview || isStartingBeta}
          onSaved={handleReviewed}
          problem={startProblem}
        />
      );
    case "leads":
      return (
        <OnboardingLeadsStep
          isStarting={isStartingPreview}
          onBack={previous === null ? null : handleBack}
          onContinue={handleNext}
          onRetry={handleStartPreview}
          organizationId={organizationId}
          progress={progress}
        />
      );
    case "address":
    case "payment":
      return address === null || step === "address" ? (
        <OnboardingAddressStep
          address={address}
          back={previous === null ? undefined : { label: "Back", onClick: handleBack }}
          notice={notice}
          onSaved={() => goTo("payment")}
          organizationId={organizationId}
          progress={progress}
        />
      ) : (
        <OnboardingPaymentStep
          address={address}
          notice={notice}
          onActivationPending={onActivationPending}
          onEditAddress={handleBack}
          organizationId={organizationId}
          progress={progress}
        />
      );
  }
}
