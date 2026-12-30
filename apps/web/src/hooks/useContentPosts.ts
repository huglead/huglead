"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { postsPollMs } from "../lib/content-posts";
import { useApiClient } from "../providers/ApiClientProvider";

export function useContentPosts(organizationId: string) {
  const apiClient = useApiClient();

  return useQuery<ContentPostSummaryDto[]>({
    queryKey: queryKeys.organizationContentPosts(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts.$get({
            param: { organizationId },
          }),
        "Failed to load the posts",
      );

      return body.data;
    },
    refetchInterval: ({ state: { data } }) => postsPollMs(data),
  });
}
