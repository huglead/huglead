"use client";

import { queryKeys, targetingWait, time } from "@huglead/shared/constants";
import type { CampaignDto, KeywordsWithoutRoomDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageData } from "./useAfterPageData";

const ANSWERS_AFTER_A_CHANGE = 5;

const STARTING_MS = time.FIFTEEN_SECONDS;

interface UseKeywordsWithoutRoomOptions {
  campaign: CampaignDto;
  isSearching: boolean;
  organizationId: string;
}

export function useKeywordsWithoutRoom({
  campaign,
  isSearching,
  organizationId,
}: UseKeywordsWithoutRoomOptions): KeywordsWithoutRoomDto {
  const { id: campaignId, keywords, version } = campaign;
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const isAfterPageData = useAfterPageData();
  const [followed, setFollowed] = useState(keywords);
  const changedAt = useRef<number | null>(null);
  const isWaiting = followed !== keywords;
  const { data = [] } = useQuery<KeywordsWithoutRoomDto>({
    enabled: isAfterPageData && isSearching && keywords.length > 0 && !isWaiting,
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].product["keywords-without-room"].$get({
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        "Failed to load which keywords are searched for",
      );

      return body.data;
    },
    queryKey: queryKeys.keywordsWithoutRoom(organizationId, campaignId, keywords),
    refetchInterval: ({ state: { data: answer = [], dataUpdateCount } }) =>
      answer.length > 0 && dataUpdateCount < ANSWERS_AFTER_A_CHANGE ? time.FIFTEEN_SECONDS : false,
  });

  useEffect(() => {
    const now = Date.now();
    const queryKey = queryKeys.keywordsWithoutRoom(organizationId, campaignId, keywords);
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
  }, [campaignId, isWaiting, keywords, organizationId, queryClient, version]);

  return isWaiting ? [] : data;
}
