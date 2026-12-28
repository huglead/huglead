"use client";

import { time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { useState } from "react";
import { useBeforeDeadline } from "../../hooks/useBeforeDeadline";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { useOnboardingCustomer } from "../../hooks/useOnboardingCustomer";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import { customerLines, customerProblemText } from "../../lib/customer-progress";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import { Note } from "../Note";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { OnboardingStepShell } from "./OnboardingStepShell";

const SLOW_AFTER_MS = 30 * time.ONE_SECOND;

interface OnboardingCustomerStepProps {
  isAskedFor: boolean;
  onBack: () => void;
  onFillIn: () => void;
  organizationId: string;
  product: ProductDto | null;
  progress: OnboardingProgressState | null;
}

export function OnboardingCustomerStep({
  isAskedFor,
  onBack,
  onFillIn,
  organizationId,
  product,
  progress,
}: Readonly<OnboardingCustomerStepProps>) {
  const { fillInYourself, isChoosing, problem, retry } = useOnboardingCustomer({
    isAskedFor,
    onFillIn,
    organizationId,
    product,
  });
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
  const isOnTime = useBeforeDeadline(startedAt, SLOW_AFTER_MS);
  const { keepFocus, ref } = useKeepFocus<HTMLDivElement>();
  const isSecondary = problem === null || problem === "failed";

  useOnboardingStepViewed("customer", organizationId, { isLeaving: isChoosing });

  const handleRetry = () => {
    keepFocus();
    setStartedAt(new Date().toISOString());
    retry();
  };

  const waitingText = isOnTime
    ? "We're using your company profile to decide who to look for. You can check it next."
    : "This is taking longer than usual. You can keep waiting, or fill it in yourself.";
  const description =
    problem === null
      ? waitingText
      : "You can choose the job titles, companies and keywords yourself.";

  return (
    <OnboardingStepShell
      back={{ label: "Back", onClick: onBack }}
      description={<span role="status">{description}</span>}
      heading={problem === null ? "Working out your ideal customer" : "Your ideal customer"}
      progress={progress}
      scene="customer"
      wide
    >
      <div className="flex flex-col gap-6 outline-none" ref={ref} tabIndex={-1}>
        <div aria-live="polite">
          {problem === null ? (
            <OnboardingChecklist lines={customerLines(product)} />
          ) : (
            <Note tone="warning">{customerProblemText[problem]}</Note>
          )}
        </div>

        <div className="flex flex-col gap-2">
          {problem === "failed" ? (
            <Button className="w-full" disabled={isChoosing} onClick={handleRetry} size="lg">
              Try again
            </Button>
          ) : null}
          <Button
            className="w-full"
            color={isSecondary ? "neutral" : "primary"}
            disabled={isChoosing}
            onClick={() => void fillInYourself()}
            size="lg"
            variant={isSecondary ? "outline" : "solid"}
          >
            Fill it in yourself
          </Button>
        </div>
      </div>
    </OnboardingStepShell>
  );
}
