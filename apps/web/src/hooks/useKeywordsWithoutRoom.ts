"use client";

import { queryKeys, targetingWait, time } from "@huglead/shared/constants";
import type { KeywordsWithoutRoomDto, ProductDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageData } from "./useAfterPageData";

const ANSWERS_AFTER_A_CHANGE = 5;

// The searches change in the background once the wait is over.
const STARTING_MS = time.FIFTEEN_SECONDS;

interface UseKeywordsWithoutRoomOptions {
  isLapsed: boolean;
  organizationId: string;
  product: ProductDto;
}

// The searches follow a changed list only after a wait, which starts again with every change of the
// product. Until then there is no answer: the api gives none, and the one from before is not shown.
export function useKeywordsWithoutRoom({
  isLapsed,
  organizationId,
  product,
}: UseKeywordsWithoutRoomOptions): KeywordsWithoutRoomDto {
  const { keywords, status } = product;
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const isAfterPageData = useAfterPageData();
  const [followed, setFollowed] = useState(keywords);
  const changedAt = useRef<number | null>(null);
  const isWaiting = followed !== keywords;
  const { data = [] } = useQuery<KeywordsWithoutRoomDto>({
    enabled:
      isAfterPageData && !isLapsed && status === "ready" && keywords.length > 0 && !isWaiting,
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].product["keywords-without-room"].$get({
            param: { organizationId },
          }),
        "Failed to load which keywords are searched for",
      );

      return body.data;
    },
    queryKey: queryKeys.keywordsWithoutRoom(organizationId, keywords),
    refetchInterval: ({ state: { data: answer = [], dataUpdateCount } }) =>
      answer.length > 0 && dataUpdateCount < ANSWERS_AFTER_A_CHANGE ? time.FIFTEEN_SECONDS : false,
  });

  // Also without a change on this page: somebody may have changed the list right before it opened.
  useEffect(() => {
    const now = Date.now();
    const queryKey = queryKeys.keywordsWithoutRoom(organizationId, keywords);
    changedAt.current = isWaiting ? (changedAt.current ?? now) : null;
    const longestWait = (changedAt.current ?? now) + targetingWait.LONGEST_MS - now;
    const askAgain = setTimeout(
      () => {
        if (isWaiting) {
          void queryClient.resetQueries({ queryKey });
          setFollowed(keywords);
        } else {
          void queryClient.invalidateQueries({ queryKey });
        }
      },
      Math.min(targetingWait.QUIET_MS, longestWait) + STARTING_MS,
    );

    return () => clearTimeout(askAgain);
  }, [isWaiting, keywords, organizationId, product, queryClient]);

  return isWaiting ? [] : data;
}
