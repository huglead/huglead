"use client";

import { queryKeys, type WrittenNetwork } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isMissing, unwrapJson } from "../lib/api-response";
import { withVersionText } from "../lib/content-posts";
import { useApiClient } from "../providers/ApiClientProvider";

interface PostText {
  network: WrittenNetwork;
  postId: string;
  text: string;
}

export function useSavePostText(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const keyOf = (postId: string) => queryKeys.organizationContentPost(organizationId, postId);

  return useMutation<string, Error, PostText>({
    mutationFn: async ({ network, postId, text }) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].versions[
            ":network"
          ].$patch({ param: { network, organizationId, postId }, json: { text } }),
        "Failed to save the post",
      );

      return text;
    },
    onSuccess: (text, { network, postId }) => {
      queryClient.setQueryData<ContentPostDto>(
        keyOf(postId),
        (post) => post && withVersionText(post, network, text),
      );
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: queryKeys.organizationContentPosts(organizationId),
      });
    },
    onError: async (err, { postId }) => {
      if (isMissing(err)) {
        await queryClient.invalidateQueries({ queryKey: keyOf(postId) });
      }
    },
  });
}
