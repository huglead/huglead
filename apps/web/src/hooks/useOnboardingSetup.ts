"use client";

import { launchStage, queryKeys } from "@huglead/shared/constants";
import type { BillingAddressDto, OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { mayHaveStarted } from "../lib/onboarding-steps";
import { useOnboardingActivationCompletion } from "./useOnboardingActivationCompletion";
import { useOrganizationBilling } from "./useOrganizationBilling";
import { useOrganizationPlan } from "./useOrganizationPlan";
import { useOrganizationPlanActivationPending } from "./useOrganizationPlanActivationPending";
import { useOrganizationProduct } from "./useOrganizationProduct";
import { useSessionUser } from "./useSessionUser";

const takesPayment = launchStage === "paid";

export interface OnboardingSetupState {
  activationTimedOut: boolean;
  address: BillingAddressDto | null;
  confirming: boolean;
  loading: boolean;
  product: ProductDto | null | undefined;
  retryLoad: () => void;
  startActivationPending: () => void;
}

function useRefreshStartedOrganization(organizationId: string) {
  const queryClient = useQueryClient();
  const userId = useSessionUser()?.id ?? null;

  return useCallback(
    async (product: ProductDto | null) => {
      const shown = queryClient.getQueryData<ProductDto | null>(
        queryKeys.organizationProduct(organizationId),
      );

      if (!takesPayment && userId !== null && mayHaveStarted(product, shown)) {
        await queryClient.refetchQueries({
          exact: true,
          queryKey: queryKeys.organizations(userId),
        });
      }
    },
    [organizationId, queryClient, userId],
  );
}

export function useOnboardingSetup(organization: OrganizationDto): OnboardingSetupState {
  const {
    clear: clearActivationPending,
    isPending: activationPending,
    pollPace: activationPollPace,
    start: startActivationPending,
    timedOut: activationTimedOut,
  } = useOrganizationPlanActivationPending(organization.id);

  const {
    data: plan,
    isPending: planPending,
    refetch: refetchPlan,
  } = useOrganizationPlan(organization.id, { activationPollPace, enabled: takesPayment });
  const {
    data: billing,
    isPending: billingPending,
    refetch: refetchBilling,
  } = useOrganizationBilling(organization.id, { enabled: takesPayment });
  const {
    data: product,
    isPending: productPending,
    refetch: refetchProduct,
  } = useOrganizationProduct(organization.id, {
    followsChanges: true,
    onRead: useRefreshStartedOrganization(organization.id),
  });

  const activated = takesPayment && plan !== undefined && plan.status !== null;
  const hasLoaded = !takesPayment || (plan !== undefined && billing !== undefined);

  useOnboardingActivationCompletion({
    activated,
    activationPending,
    clearActivationPending,
    organizationId: organization.id,
  });

  const retryLoad = useCallback(() => {
    if (takesPayment && plan === undefined) {
      void refetchPlan();
    }

    if (takesPayment && billing === undefined) {
      void refetchBilling();
    }

    if (product === undefined) {
      void refetchProduct();
    }
  }, [billing, plan, product, refetchBilling, refetchPlan, refetchProduct]);

  return {
    activationTimedOut,
    address: billing?.address ?? null,
    confirming: takesPayment && (activated || activationPending),
    loading: productPending || (takesPayment && (planPending || billingPending)),
    product: hasLoaded ? product : undefined,
    retryLoad,
    startActivationPending,
  };
}
