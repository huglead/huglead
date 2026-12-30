"use client";

import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation, useMutationState } from "@tanstack/react-query";
import { toast } from "sonner";
import * as z from "zod";
import { unwrapJson } from "../lib/api-response";
import { isAlreadyOut, type PostPress, publishProblem } from "../lib/content-sending";
import { forgetLanding } from "../lib/post-landing";
import { useApiClient } from "../providers/ApiClientProvider";
import { useReadPostAgain } from "./useReadPostAgain";
import { useStorePost } from "./useStorePost";

interface UsePublishPostInput {
  onOpen: (postId: string) => void;
  organizationId: string;
}

const PostPressSchema = z.object({ at: z.iso.datetime(), postId: z.string() });

function publishKey(organizationId: string) {
  return ["publish-post", organizationId] as const;
}

export function usePublishPost({ onOpen, organizationId }: UsePublishPostInput) {
  const apiClient = useApiClient();
  const readAgain = useReadPostAgain(organizationId);
  const storePost = useStorePost(organizationId);

  return useMutation<ContentPostDto, Error, PostPress>({
    mutationKey: publishKey(organizationId),
    mutationFn: async ({ postId }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].publish.$post({
            param: { organizationId, postId },
          }),
        "Failed to post",
      );

      return body.data;
    },
    onSuccess: (post) => void storePost(post),
    onError: async (err, { postId }) => {
      const post = await readAgain(postId);
      const isAnswerLost = post?.status === "out" && !isAlreadyOut(err);

      if (isAnswerLost) {
        return;
      }

      forgetLanding();
      toast.error(publishProblem(err, post?.versions ?? []), {
        action: { label: "Open", onClick: () => onOpen(postId) },
      });
    },
  });
}

export function usePostPresses(organizationId: string): PostPress[] {
  return useMutationState({
    filters: { mutationKey: publishKey(organizationId), status: "pending" },
    select: ({ state: { variables } }) => PostPressSchema.parse(variables),
  });
}
