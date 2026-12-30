"use client";

import type { WrittenNetwork } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { CONTENT_NETWORK_NAMES } from "../lib/content-accounts";
import { needsContentAccount, writingProblem } from "../lib/content-posts";
import { useApiClient } from "../providers/ApiClientProvider";
import { useStorePost } from "./useStorePost";

interface PostVersion {
  network: WrittenNetwork;
  postId: string;
}

export function useWritePostVersion(organizationId: string) {
  const apiClient = useApiClient();
  const storePost = useStorePost(organizationId);

  return useMutation<ContentPostDto, Error, PostVersion>({
    mutationFn: async ({ network, postId }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].versions[
            ":network"
          ].write.$post({ param: { network, organizationId, postId } }),
        "Failed to start writing",
      );

      return body.data;
    },
    onSuccess: (post) => void storePost(post),
    onError: (err, { network }) => {
      toast.error(
        needsContentAccount(err)
          ? `${CONTENT_NETWORK_NAMES[network]} isn't connected any more. Connect it first.`
          : writingProblem(err),
      );
    },
  });
}
