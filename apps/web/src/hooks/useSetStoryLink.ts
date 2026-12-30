"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { ALREADY_OUT, isAlreadyOut } from "../lib/content-sending";
import { trackSave } from "../lib/unsaved-changes";
import { useApiClient } from "../providers/ApiClientProvider";
import { useReadPostAgain } from "./useReadPostAgain";

export function useSetStoryLink(
  organizationId: string,
  postId: string,
): (hasStoryLink: boolean) => void {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const readAgain = useReadPostAgain(organizationId);
  const show = (hasStoryLink: boolean) => {
    queryClient.setQueryData<ContentPostDto>(
      queryKeys.organizationContentPost(organizationId, postId),
      (post) => post && { ...post, hasStoryLink },
    );
  };

  const { mutateAsync } = useMutation<void, Error, boolean>({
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
    onError: (err, hasStoryLink) => {
      if (isAlreadyOut(err)) {
        toast.error(ALREADY_OUT);
        void readAgain(postId);
        return;
      }

      show(!hasStoryLink);
      toast.error(
        hasStoryLink
          ? "The story link wasn't added. Try again."
          : "The story link wasn't removed. Try again.",
      );
    },
  });

  return (hasStoryLink) => {
    const saving = Promise.allSettled([mutateAsync(hasStoryLink)]).then(
      ([{ status }]) => status === "fulfilled",
    );
    const stopTracking = trackSave(async () => saving);
    void saving.then(stopTracking);
  };
}
