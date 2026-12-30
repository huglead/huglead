"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useSetStoryLink(organizationId: string, postId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const show = (hasStoryLink: boolean) => {
    queryClient.setQueryData<ContentPostDto>(
      queryKeys.organizationContentPost(organizationId, postId),
      (post) => post && { ...post, hasStoryLink },
    );
  };

  return useMutation<void, Error, boolean>({
    mutationFn: async (hasStoryLink) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].$patch({
            param: { organizationId, postId },
            json: { hasStoryLink },
          }),
        "Failed to change the story link",
      );
    },
    onMutate: show,
    scope: { id: `story-link:${postId}` },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: queryKeys.organizationContentPosts(organizationId),
      });
    },
    onError: (_err, hasStoryLink) => {
      show(!hasStoryLink);
      toast.error(
        hasStoryLink
          ? "The story link wasn't added. Try again."
          : "The story link wasn't removed. Try again.",
      );
    },
  });
}
