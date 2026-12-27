"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { queryKeys } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useForm, useFormState, type FieldValues, type UseFormReturn } from "react-hook-form";
import type * as z from "zod";
import { isSame } from "../lib/autosave";
import { pickFields } from "../lib/changed-fields";
import {
  CompanyGoalsFormSchema,
  toCompanyGoalsFormValues,
  type CompanyGoals,
  type CompanyGoalsFormValues,
} from "../lib/company-goals-form";
import {
  CompanyProfileFormSchema,
  toCompanyProfileFormValues,
  type CompanyProfile,
  type CompanyProfileFormValues,
} from "../lib/company-profile-form";
import { isReadingWebsite } from "../lib/onboarding-steps";
import {
  SocialAccountsFormSchema,
  toFoundAccountsFormValues,
  type SavedSocialAccounts,
  type SocialAccountsFormValues,
} from "../lib/social-accounts-form";

const KEEP_EDITS = { keepDirtyValues: true, keepErrors: true, keepIsSubmitted: true } as const;
const DROP_EDITS = { keepDirtyValues: false, keepErrors: false } as const;

interface UseOnboardingFormsOptions {
  organizationId: string;
  product: ProductDto | null;
}

interface UseOnboardingFormOptions<
  Values extends FieldValues,
  Saved,
> extends UseOnboardingFormsOptions {
  schema: z.ZodType<Saved, Values>;
  toValues: (product: ProductDto | null) => Values;
}

interface OnboardingForm<Values extends FieldValues, Saved> {
  before: RefObject<Values>;
  form: UseFormReturn<Values, unknown, Saved>;
  isEdited: boolean;
  takeSaved: () => void;
}

export interface OnboardingForms {
  accounts: OnboardingForm<SocialAccountsFormValues, SavedSocialAccounts>;
  goals: OnboardingForm<CompanyGoalsFormValues, CompanyGoals>;
  profile: OnboardingForm<CompanyProfileFormValues, CompanyProfile>;
}

function useOnboardingForm<Values extends FieldValues, Saved>({
  organizationId,
  product,
  schema,
  toValues,
}: UseOnboardingFormOptions<Values, Saved>): OnboardingForm<Values, Saved> {
  const queryClient = useQueryClient();
  const isReplaced = isReadingWebsite(product);
  const values = useMemo(() => toValues(product), [product, toValues]);
  const before = useRef(values);
  const form = useForm<Values, unknown, Saved>({
    resetOptions: KEEP_EDITS,
    resolver: useMemo(() => zodResolver(schema), [schema]),
    values,
  });
  const { control, getValues, reset } = form;
  const { dirtyFields } = useFormState({ control });

  useLayoutEffect(() => {
    const typed = getValues();
    const edited = pickFields(
      before.current,
      (name) => name in dirtyFields && !isSame(values[name], typed[name]),
    );
    before.current = { ...values, ...edited };
  });

  useEffect(() => {
    if (isReplaced) {
      reset(toValues(product), DROP_EDITS);
    }
  }, [isReplaced, product, reset, toValues]);

  return {
    before,
    form,
    isEdited: Object.keys(dirtyFields).length > 0,
    takeSaved: () => {
      const queryKey = queryKeys.organizationProduct(organizationId);
      reset(toValues(queryClient.getQueryData<ProductDto | null>(queryKey) ?? null), DROP_EDITS);
    },
  };
}

export function useOnboardingForms(options: UseOnboardingFormsOptions): OnboardingForms {
  return {
    accounts: useOnboardingForm({
      ...options,
      schema: SocialAccountsFormSchema,
      toValues: toFoundAccountsFormValues,
    }),
    goals: useOnboardingForm({
      ...options,
      schema: CompanyGoalsFormSchema,
      toValues: toCompanyGoalsFormValues,
    }),
    profile: useOnboardingForm({
      ...options,
      schema: CompanyProfileFormSchema,
      toValues: toCompanyProfileFormValues,
    }),
  };
}
