"use client";

import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { type PostPress, unscheduleProblem } from "../lib/content-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { postPressOptions } from "./usePostPresses";
import { useReadPostAgain } from "./useReadPostAgain";
import { useStorePost } from "./useStorePost";

export function useUnschedulePost(organizationId: string) {
  const apiClient = useApiClient();
  const readAgain = useReadPostAgain(organizationId);
  const storePost = useStorePost(organizationId);

  return useMutation<ContentPostDto, Error, PostPress>({
    ...postPressOptions(organizationId),
    mutationFn: async ({ postId }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].unschedule.$post({
            param: { organizationId, postId },
          }),
        "Failed to unschedule the post",
      );

      return body.data;
    },
    onSuccess: (post) => {
      void storePost(post);
      toast.success("Moved to drafts");
    },
    onError: async (err, { postId }) => {
      const post = await readAgain(postId);

      if (post?.status === "draft") {
        toast.success("Moved to drafts");
      } else {
        toast.error(unscheduleProblem(err));
      }
    },
  });
}
