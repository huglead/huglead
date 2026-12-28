"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys, time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

const BUILD_POLL_MS = 2 * time.ONE_SECOND;
const DELAYED_POLL_MS = 15 * time.ONE_SECOND;
const FOLLOW_POLL_MS = 5 * time.ONE_SECOND;

interface UseOrganizationProductOptions {
  enabled?: boolean;
  followsChanges?: boolean;
  onRead?: (product: ProductDto | null) => Promise<void>;
}

async function fetchOrganizationProduct(
  apiClient: RpcClient,
  organizationId: string,
  failedText = "Failed to load the company profile",
): Promise<ProductDto | null> {
  const body = await unwrapJson(
    () =>
      apiClient.api.organizations[":organizationId"].product.$get({
        param: { organizationId },
      }),
    failedText,
  );

  return body.data;
}

export function organizationProductQuery(
  apiClient: RpcClient,
  organizationId: string,
  failedText?: string,
) {
  return queryOptions<ProductDto | null>({
    queryKey: queryKeys.organizationProduct(organizationId),
    queryFn: () => fetchOrganizationProduct(apiClient, organizationId, failedText),
  });
}

export function useOrganizationProduct(
  organizationId: string,
  { enabled = true, followsChanges = false, onRead }: UseOrganizationProductOptions = {},
) {
  const apiClient = useApiClient();
  const idlePollMs = followsChanges ? FOLLOW_POLL_MS : false;

  return useQuery({
    ...organizationProductQuery(apiClient, organizationId),
    enabled,
    queryFn: async () => {
      const product = await fetchOrganizationProduct(apiClient, organizationId);
      await onRead?.(product);
      return product;
    },
    refetchInterval: ({ state: { data } }) => {
      if (data?.status !== "building") {
        return idlePollMs;
      }

      return data.isSetupDelayed ? DELAYED_POLL_MS : BUILD_POLL_MS;
    },
    refetchOnWindowFocus: followsChanges ? "always" : false,
  });
}
