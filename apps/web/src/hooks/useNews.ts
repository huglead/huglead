"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { NewsDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { newsPollMs } from "../lib/news";
import { useApiClient } from "../providers/ApiClientProvider";

export function useNews(organizationId: string, { enabled }: { enabled: boolean }) {
  const apiClient = useApiClient();
  const queryKey = queryKeys.organizationNews(organizationId);

  return useQuery<NewsDto>({
    queryKey,
    queryFn: async ({ client }) => {
      const last = client.getQueryState<NewsDto>(queryKey);
      const isWaiting = last?.status === "success" && last.data?.status === "searching";
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.news.$get({
            param: { organizationId },
            query: isWaiting ? { waiting: "true" } : {},
          }),
        "Failed to load the news",
      );

      return body.data;
    },
    enabled,
    refetchInterval: ({ state: { data, status } }) =>
      status === "error" ? false : newsPollMs(data),
  });
}
