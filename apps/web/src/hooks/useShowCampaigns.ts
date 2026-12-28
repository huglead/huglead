"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { CampaignListDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";

export function useShowCampaigns(organizationId: string) {
  const queryClient = useQueryClient();

  return async (update: (list: CampaignListDto) => CampaignListDto): Promise<void> => {
    const queryKey = queryKeys.organizationCampaigns(organizationId);

    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<CampaignListDto>(queryKey, (list) => list && update(list));
    queryClient.removeQueries({ queryKey: queryKeys.leadDetails(organizationId) });
    await Promise.all(
      [queryKeys.leadLists(organizationId), queryKeys.organizationProduct(organizationId)].map(
        async (staleKey) =>
          queryClient.invalidateQueries({ queryKey: staleKey, refetchType: "none" }),
      ),
    );
  };
}
