"use client";

import { Button } from "@huglead/ui";
import type { RefObject } from "react";
import type { UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import { useSaveOnboardingForm } from "../../hooks/useSaveOnboardingForm";
import { getErrorMessage } from "../../lib/api-response";
import {
  websiteHost,
  type CompanyProfile,
  type CompanyProfileFormValues,
} from "../../lib/company-profile-form";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import { Note } from "../Note";
import { OnboardingStepShell } from "./OnboardingStepShell";
import {
  CompanyDescriptionField,
  CompanyNameFields,
  CompanyProofFields,
} from "./profile/CompanyProfileFields";

export type CompanyProfileForm = UseFormReturn<CompanyProfileFormValues, unknown, CompanyProfile>;

const LISTS = ["keyFeatures", "socialProof"] as const;

const BY_HAND = {
  description: "Tell us what you sell and who it's for. We use it to find your leads.",
  heading: "Describe your company",
} as const;

const TO_CHECK = {
  description: "We use this profile to find your leads. Fix anything that's wrong.",
  heading: "Check your company profile",
} as const;

const FROM_WEBSITE = {
  ...TO_CHECK,
  description: "This is what we found on your website. Fix anything that's wrong.",
} as const;

interface OnboardingProfileStepProps {
  before: RefObject<CompanyProfileFormValues>;
  form: CompanyProfileForm;
  isFromWebsite: boolean;
  isPrefilled: boolean;
  onBack: () => void;
  onSaved: () => void;
  organizationId: string;
  progress: OnboardingProgressState | null;
  unreadWebsite: string | null;
}

export function OnboardingProfileStep({
  before,
  form,
  isFromWebsite,
  isPrefilled,
  onBack,
  onSaved,
  organizationId,
  progress,
  unreadWebsite,
}: Readonly<OnboardingProfileStepProps>) {
  const { control, handleSubmit, register, setError } = form;
  const { isSaving, save } = useSaveOnboardingForm({ before, fields: LISTS, organizationId });

  useOnboardingStepViewed("profile", organizationId);

  const onSubmit = handleSubmit(async (profile) => {
    try {
      const problems = await save(profile);

      if (problems.length === 0) {
        onSaved();
      }

      problems.forEach(({ field, text }) => setError(field, { message: text }));
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save your company profile. Please try again."));
    }
  });

  const { description, heading } = isPrefilled
    ? isFromWebsite
      ? FROM_WEBSITE
      : TO_CHECK
    : BY_HAND;

  return (
    <OnboardingStepShell
      back={{ label: "Back", onClick: onBack }}
      description={description}
      heading={heading}
      progress={progress}
      scene="profile"
      wide
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={onSubmit}>
        {unreadWebsite === null ? null : (
          <Note role="alert" tone="warning">
            We couldn't write a profile from {websiteHost(unreadWebsite)}. Fill it in yourself, or
            go back to try again.
          </Note>
        )}

        <CompanyNameFields control={control} register={register} />
        <CompanyDescriptionField control={control} register={register} rows={5} />
        <CompanyProofFields control={control} />

        <Button className="mt-1.5 w-full" disabled={isSaving} size="lg" type="submit">
          {isSaving ? "Saving…" : "Continue"}
        </Button>
      </form>
    </OnboardingStepShell>
  );
}
