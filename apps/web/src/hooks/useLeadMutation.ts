"use client";

import { httpStatus, queryKeys } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import {
  notifyManager,
  useMutation,
  type UseMutationResult,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError } from "../lib/api-response";

interface LeadMutationOptions<Change> {
  leadId: string;
  mutationFn: (change: Change) => Promise<LeadDetailsDto>;
  onChanged?: (lead: LeadDetailsDto) => void;
  organizationId: string;
}

function untilShown(): Promise<void> {
  return new Promise((resolve) => notifyManager.schedule(resolve));
}

export function useLeadMutation<Change>({
  leadId,
  mutationFn,
  onChanged,
  organizationId,
}: LeadMutationOptions<Change>): UseMutationResult<LeadDetailsDto, Error, Change> {
  const queryClient = useQueryClient();
  const leadKey = queryKeys.lead(organizationId, leadId);
  const listsKey = queryKeys.leadLists(organizationId);

  return useMutation<LeadDetailsDto, Error, Change>({
    mutationFn,
    mutationKey: listsKey,
    onError: (err) => {
      if (err instanceof ApiError && err.status === httpStatus.CONFLICT) {
        void queryClient.invalidateQueries({ queryKey: leadKey });
      }
    },
    onMutate: async () => queryClient.cancelQueries({ queryKey: listsKey }),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: listsKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: listsKey });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        });
      }
    },
    onSuccess: (changed) => {
      queryClient.setQueryData(leadKey, changed);
      onChanged?.(changed);

      return untilShown();
    },
    scope: { id: `lead:${leadId}` },
  });
}
