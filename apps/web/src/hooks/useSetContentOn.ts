"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useSetContentOn(organizationId: string): (isOn: boolean) => void {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.organizationContent(organizationId);
  const mutationKey = ["set-content-on", organizationId];

  const show = (isOn: boolean) => {
    queryClient.setQueryData<ContentDto>(queryKey, (content) =>
      content?.status === "on" ? { ...content, isOn } : content,
    );
  };

  const { mutate } = useMutation<void, Error, boolean>({
    mutationKey,
    mutationFn: async (isOn) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.$patch({
            param: { organizationId },
            json: { isOn },
          }),
        "Failed to change Social posts",
      );
    },
    scope: { id: `set-content-on:${organizationId}` },
    onMutate: async (isOn) => {
      await queryClient.cancelQueries({ exact: true, queryKey });
      show(isOn);
    },
    onError: (_err, isOn) => {
      show(!isOn);
      toast.error(`Social posts weren't turned ${isOn ? "on" : "off"}. Try again.`);
    },
    onSettled: async () => {
      const isLast = queryClient.isMutating({ mutationKey }) === 1;

      if (isLast) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey }),
          queryClient.invalidateQueries({ queryKey: queryKeys.organizationNews(organizationId) }),
        ]);
      }
    },
  });

  return mutate;
}
