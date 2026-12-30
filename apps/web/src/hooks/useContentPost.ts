"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { isMissing, unwrapJson } from "../lib/api-response";
import { postsPollMs } from "../lib/content-posts";
import { useApiClient } from "../providers/ApiClientProvider";

const MAX_RETRIES = 3;

export function useContentPost(organizationId: string, postId: string | null) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.organizationContentPost(organizationId, postId ?? "");

  return useQuery<ContentPostDto>({
    queryKey,
    queryFn:
      postId === null
        ? skipToken
        : async () => {
            const before = queryClient.getQueryState<ContentPostDto>(queryKey)?.dataUpdateCount;
            const body = await unwrapJson(
              () =>
                apiClient.api.organizations[":organizationId"].content.posts[":postId"].$get({
                  param: { organizationId, postId },
                }),
              "Failed to load the post",
            );
            const stored = queryClient.getQueryState<ContentPostDto>(queryKey);

            return stored?.data !== undefined && stored.dataUpdateCount !== before
              ? stored.data
              : body.data;
          },
    refetchInterval: ({ state: { data, error } }) =>
      data === undefined || isMissing(error) ? false : postsPollMs([data]),
    retry: (failureCount, error) => !isMissing(error) && failureCount < MAX_RETRIES,
    staleTime: 0,
  });
}
