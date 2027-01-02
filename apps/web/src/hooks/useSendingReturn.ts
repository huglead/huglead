"use client";

import { httpStatus, queryKeys } from "@huglead/shared/constants";
import type { ConfirmSendingConnectionBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError, getErrorMessage, unwrapJson } from "../lib/api-response";
import { readSendingReturn, SENDING_ERROR_MESSAGES, SENDING_FAILED } from "../lib/sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLoginReturn } from "./useLoginReturn";
import { sendingQuery } from "./useSending";

const CONFIRM_RETRIES = 3;

interface UseSendingReturnResult {
  isConfirming: boolean;
  isReturning: boolean;
  problem: string | null;
}

function isWorthRetrying(retries: number, err: Error): boolean {
  const isRefused =
    err instanceof ApiError &&
    err.status < httpStatus.INTERNAL_SERVER_ERROR &&
    err.status !== httpStatus.NOT_FOUND;

  return !isRefused && retries < CONFIRM_RETRIES;
}

export function useSendingReturn(organizationId: string): UseSendingReturnResult {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [returned] = useState(() => readSendingReturn(searchParams));

  const { error, isError, isSuccess, mutate } = useMutation({
    mutationFn: async (confirmation: ConfirmSendingConnectionBody) =>
      unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].sending.connections.confirm.$post({
            param: { organizationId },
            json: confirmation,
          }),
        SENDING_FAILED,
      ),
    retry: isWorthRetrying,
    onSettled: async () =>
      Promise.all([
        queryClient.prefetchQuery({ ...sendingQuery(apiClient, organizationId), staleTime: 0 }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSequences(organizationId),
        }),
      ]),
  });

  useLoginReturn(returned, mutate);

  return {
    isConfirming: returned?.confirmation != null && !isSuccess && !isError,
    isReturning: returned !== null,
    problem: isError
      ? getErrorMessage(error, SENDING_FAILED, SENDING_ERROR_MESSAGES)
      : (returned?.problem ?? null),
  };
}
