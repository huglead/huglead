"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys } from "@huglead/shared/constants";
import type { PeopleGroupDto, SequencePeopleGroup } from "@huglead/shared/dtos";
import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { placeKey, type PeoplePlace } from "../lib/sequence-people";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignOfSequence } from "./useSequence";

export interface PeopleOfSequence extends CampaignOfSequence {
  place: PeoplePlace;
}

type People = PeopleGroupDto["people"];

interface PeoplePage {
  group?: SequencePeopleGroup;
  page: number;
}

async function loadPeople(
  apiClient: RpcClient,
  { campaignId, organizationId, place }: PeopleOfSequence,
  { group, page }: PeoplePage,
): Promise<PeopleGroupDto[]> {
  const body = await unwrapJson(
    () =>
      apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].sequence.people.$get({
        param: { campaignId, organizationId },
        query: { ...place, group, page: String(page) },
      }),
    "Failed to load the people",
  );

  return body.data.groups;
}

function peopleKey({ campaignId, organizationId, place }: PeopleOfSequence) {
  return queryKeys.organizationSequencePeople(organizationId, campaignId, placeKey(place));
}

/** The first people of every group. */
export function useSequencePeople(input: PeopleOfSequence) {
  const apiClient = useApiClient();

  return useQuery<PeopleGroupDto[]>({
    queryFn: () => loadPeople(apiClient, input, { page: 1 }),
    queryKey: peopleKey(input),
    staleTime: 0,
  });
}

/** The rest of a long group, from the second page on. Nothing is loaded before it is asked for. */
export function useMorePeople(input: PeopleOfSequence, group: SequencePeopleGroup) {
  const apiClient = useApiClient();

  return useInfiniteQuery<People, Error, InfiniteData<People, number>, QueryKey, number>({
    enabled: ({ state: { data } }) => data !== undefined,
    getNextPageParam: (_last, _pages, lastPage) => lastPage + 1,
    initialPageParam: 2,
    queryFn: async ({ pageParam: page }) => {
      const groups = await loadPeople(apiClient, input, { group, page });
      return groups.flatMap(({ people }) => people);
    },
    queryKey: [...peopleKey(input), group],
    staleTime: 0,
  });
}
