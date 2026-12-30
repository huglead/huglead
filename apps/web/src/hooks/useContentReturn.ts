"use client";

import { httpStatus, queryKeys } from "@huglead/shared/constants";
import type { ConfirmContentAccountBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError, unwrapJson } from "../lib/api-response";
import { contentReturnProblem } from "../lib/content-accounts";
import { readContentReturn } from "../lib/content-return";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLoginReturn } from "./useLoginReturn";

const CONFIRM_RETRIES = 3;

interface UseContentReturnResult {
  hasReturned: boolean;
  isConfirming: boolean;
  problem: string | null;
  storyId: string | null;
}

function isWorthRetrying(retries: number, err: Error): boolean {
  const isRefused = err instanceof ApiError && err.status < httpStatus.INTERNAL_SERVER_ERROR;

  return !isRefused && retries < CONFIRM_RETRIES;
}

export function useContentReturn(organizationId: string): UseContentReturnResult {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [returned] = useState(() => readContentReturn(searchParams));

  const { error, isError, isSuccess, mutate } = useMutation({
    mutationFn: async (confirmation: ConfirmContentAccountBody) =>
      unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.accounts.confirm.$post({
            param: { organizationId },
            json: confirmation,
          }),
        "Failed to connect the account",
      ),
    retry: isWorthRetrying,
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
  });

  useLoginReturn(returned, mutate);

  if (returned === null) {
    return { hasReturned: false, isConfirming: false, problem: null, storyId: null };
  }

  return {
    hasReturned: true,
    isConfirming: returned.confirmation !== null && !isSuccess && !isError,
    problem: isSuccess ? null : contentReturnProblem(error, returned.network),
    storyId: returned.storyId,
  };
}
