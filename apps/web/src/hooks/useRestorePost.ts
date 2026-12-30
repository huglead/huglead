"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useRestorePost(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  const restoring = useMutation<void, Error, string>({
    mutationFn: async (postId) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].restore.$post({
            param: { organizationId, postId },
          }),
        "Failed to bring the post back",
      );
    },
    onError: (_err, postId) => {
      toast.error("The post didn't come back.", {
        action: { label: "Try again", onClick: () => restoring.mutate(postId) },
      });
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationContentPosts(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
      ]);
    },
  });

  return restoring;
}
