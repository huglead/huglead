"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentNetwork, ContentPostDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { isMissing, unwrapJson } from "../lib/api-response";
import { withVersionText } from "../lib/content-posts";
import { isAlreadyOut } from "../lib/content-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useReadPostAgain } from "./useReadPostAgain";

interface PostText {
  network: ContentNetwork;
  postId: string;
  text: string;
}

export function useSavePostText(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const readAgain = useReadPostAgain(organizationId);
  const keyOf = (postId: string) => queryKeys.organizationContentPost(organizationId, postId);

  return useMutation<string, Error, PostText>({
    mutationFn: async ({ network, postId, text }) => {
      try {
        await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].content.posts[":postId"].versions[
              ":network"
            ].$patch({ param: { network, organizationId, postId }, json: { text } }),
          "Failed to save the post",
        );
      } catch (err) {
        const post = err instanceof Error && isAlreadyOut(err) ? await readAgain(postId) : null;
        const sent = post?.versions.find((version) => version.network === network);

        if (sent === undefined) {
          throw err;
        }

        toast.error("This post is already going out, without your last change");
        return sent.text;
      }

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
