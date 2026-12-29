"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type { XAccountsNotFoundDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageData } from "./useAfterPageData";

const FOLLOW_POLL_MS = time.THIRTY_SECONDS;
const NOTHING_TO_SAY: XAccountsNotFoundDto = { own: [], competitors: [] };

interface UseXAccountsNotFoundOptions {
  enabled: boolean;
  followsChanges?: boolean;
  organizationId: string;
}

export function useXAccountsNotFound({
  enabled,
  followsChanges = false,
  organizationId,
}: UseXAccountsNotFoundOptions): XAccountsNotFoundDto {
  const apiClient = useApiClient();
  const isAfterPageData = useAfterPageData();
  const { data = NOTHING_TO_SAY, isError } = useQuery<XAccountsNotFoundDto>({
    enabled: isAfterPageData && enabled,
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].product["x-accounts-not-found"].$get({
            param: { organizationId },
          }),
        "Failed to load which X accounts weren't found",
      );

      return body.data;
    },
    queryKey: queryKeys.xAccountsNotFound(organizationId),
    refetchInterval: followsChanges ? FOLLOW_POLL_MS : false,
  });

  return enabled && !isError ? data : NOTHING_TO_SAY;
}
