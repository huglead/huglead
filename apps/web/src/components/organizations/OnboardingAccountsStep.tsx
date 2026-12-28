"use client";

import { Button } from "@huglead/ui";
import type { RefObject } from "react";
import { useFormState, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { useOnboardingStepViewed } from "../../hooks/useOnboardingStepViewed";
import { useUpdateProduct } from "../../hooks/useUpdateProduct";
import { getErrorMessage } from "../../lib/api-response";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import {
  accountsToSave,
  companyAccountFields,
  personalAccountFields,
  type SavedSocialAccounts,
  type SocialAccountsFormValues,
} from "../../lib/social-accounts-form";
import { SocialAccountFields } from "./accounts/SocialAccountFields";
import { OnboardingStepShell } from "./OnboardingStepShell";

type AccountsForm = UseFormReturn<SocialAccountsFormValues, unknown, SavedSocialAccounts>;

const SOCIAL_ACCOUNTS = [...companyAccountFields, ...personalAccountFields];

interface OnboardingAccountsStepProps {
  before: RefObject<SocialAccountsFormValues>;
  form: AccountsForm;
  onBack: () => void;
  onSaved: () => void;
  organizationId: string;
  progress: OnboardingProgressState | null;
}

export function OnboardingAccountsStep({
  before,
  form,
  onBack,
  onSaved,
  organizationId,
  progress,
}: Readonly<OnboardingAccountsStepProps>) {
  const { control, handleSubmit, register } = form;
  const { errors } = useFormState({ control });
  const updateProduct = useUpdateProduct();

  useOnboardingStepViewed("accounts", organizationId);

  const onSubmit = handleSubmit(async (accounts) => {
    const startedFrom = before.current;

    try {
      await updateProduct.mutateAsync({
        changes: (latest) => ({ ownAccounts: accountsToSave(accounts, startedFrom, latest) }),
        organizationId,
      });
      onSaved();
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save your accounts. Please try again."));
    }
  });

  return (
    <OnboardingStepShell
      back={{ label: "Back", onClick: onBack }}
      description="People who engage with these accounts can become leads. Huglead reads only the accounts you keep here."
      heading="Add your social accounts"
      progress={progress}
      scene="accounts"
      wide
    >
      <form className="flex flex-col gap-5" noValidate onSubmit={onSubmit}>
        <SocialAccountFields errors={errors} fields={SOCIAL_ACCOUNTS} register={register} />

        <Button className="mt-1 w-full" disabled={updateProduct.isPending} size="lg" type="submit">
          {updateProduct.isPending ? "Saving…" : "Continue"}
        </Button>
      </form>
    </OnboardingStepShell>
  );
}
