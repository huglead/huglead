"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";

export function useReadPostAgain(
  organizationId: string,
): (postId: string) => Promise<ContentPostDto | undefined> {
  const queryClient = useQueryClient();

  return async (postId) => {
    const queryKey = queryKeys.organizationContentPost(organizationId, postId);

    await Promise.all([
      queryClient.refetchQueries({ exact: true, queryKey }),
      queryClient.invalidateQueries({
        exact: true,
        queryKey: queryKeys.organizationContentPosts(organizationId),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
    ]);

    return queryClient.getQueryData<ContentPostDto>(queryKey);
  };
}
