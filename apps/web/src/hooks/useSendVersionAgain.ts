"use client";

import type { ContentNetwork, ContentPostDto } from "@huglead/shared/dtos";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { isAlreadyOut, sendAgainProblem } from "../lib/content-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useReadPostAgain } from "./useReadPostAgain";
import { useStorePost } from "./useStorePost";

export function useSendVersionAgain(organizationId: string, postId: string) {
  const apiClient = useApiClient();
  const readAgain = useReadPostAgain(organizationId);
  const storePost = useStorePost(organizationId);

  return useMutation<ContentPostDto, Error, ContentNetwork>({
    mutationFn: async (network) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].versions[
            ":network"
          ].send.$post({ param: { network, organizationId, postId } }),
        "Failed to post",
      );

      return body.data;
    },
    onSuccess: (post) => void storePost(post),
    onError: async (err, network) => {
      const post = await readAgain(postId);
      const versions = (post?.versions ?? []).filter((version) => version.network === network);
      const isFailed = versions.every(({ state }) => state === "not_sent");

      if (isFailed || isAlreadyOut(err)) {
        toast.error(sendAgainProblem(err, network, versions));
      }
    },
  });
}
