"use client";

import { Button } from "@huglead/ui";
import type { RefObject } from "react";
import type { UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import { useSaveOnboardingForm } from "../../hooks/useSaveOnboardingForm";
import { getErrorMessage } from "../../lib/api-response";
import type { CompanyGoals, CompanyGoalsFormValues } from "../../lib/company-goals-form";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import { CampaignGoalFields, PainPointsField } from "./goals/CompanyGoalsFields";
import { OnboardingStepShell } from "./OnboardingStepShell";

export type CompanyGoalsForm = UseFormReturn<CompanyGoalsFormValues, unknown, CompanyGoals>;

const LISTS = ["painPoints"] as const;

interface OnboardingGoalsStepProps {
  before: RefObject<CompanyGoalsFormValues>;
  form: CompanyGoalsForm;
  onBack: () => void;
  onSaved: () => void;
  organizationId: string;
  progress: OnboardingProgressState | null;
}

export function OnboardingGoalsStep({
  before,
  form,
  onBack,
  onSaved,
  organizationId,
  progress,
}: Readonly<OnboardingGoalsStepProps>) {
  const { control, handleSubmit, setError } = form;
  const { isSaving, save } = useSaveOnboardingForm({ before, fields: LISTS, organizationId });

  useOnboardingStepViewed("goals", organizationId);

  const onSubmit = handleSubmit(async (goals) => {
    try {
      const problems = await save(goals);

      if (problems.length === 0) {
        onSaved();
      }

      problems.forEach(({ field, text }) => setError(field, { message: text }));
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save your goals. Please try again."));
    }
  });

  return (
    <OnboardingStepShell
      back={{ label: "Back", onClick: onBack }}
      description="We write a message for each lead. Tell us what problems you solve, what your goal is and how you want to sound."
      heading="What do you want from your leads?"
      progress={progress}
      scene="goals"
      wide
    >
      <form className="flex flex-col gap-5" noValidate onSubmit={onSubmit}>
        <PainPointsField control={control} />
        <CampaignGoalFields control={control} />

        <Button className="mt-1 w-full" disabled={isSaving} size="lg" type="submit">
          {isSaving ? "Saving…" : "Continue"}
        </Button>
      </form>
    </OnboardingStepShell>
  );
}
