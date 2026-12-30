"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { withoutPost } from "../lib/content-posts";
import { ALREADY_OUT, isAlreadyOut } from "../lib/content-sending";
import { finishSaves } from "../lib/unsaved-changes";
import { useApiClient } from "../providers/ApiClientProvider";
import { useRestorePost } from "./useRestorePost";

export function useDiscardPost(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { mutate: restore } = useRestorePost(organizationId);
  const listKey = queryKeys.organizationContentPosts(organizationId);

  return useMutation<void, Error, string>({
    mutationFn: async (postId) => {
      await finishSaves();
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].$delete({
            param: { organizationId, postId },
          }),
        "Failed to discard the post",
      );
    },
    onMutate: async (postId) => {
      await queryClient.cancelQueries({ exact: true, queryKey: listKey });
      queryClient.setQueryData<ContentPostSummaryDto[]>(
        listKey,
        (posts) => posts && withoutPost(posts, postId),
      );
    },
    onSuccess: (_data, postId) => {
      toast.success("Post discarded", {
        action: { label: "Undo", onClick: () => restore(postId) },
        duration: time.TEN_SECONDS,
      });
    },
    onError: (err) => {
      toast.error(isAlreadyOut(err) ? ALREADY_OUT : "The post wasn't discarded. Try again.");
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ exact: true, queryKey: listKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
      ]);
    },
  });
}
