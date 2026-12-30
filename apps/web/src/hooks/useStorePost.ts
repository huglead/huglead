"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentPostDto, ContentPostSummaryDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { withPost } from "../lib/content-posts";

export function useStorePost(organizationId: string): (post: ContentPostDto) => Promise<void> {
  const queryClient = useQueryClient();

  return async (post) => {
    const listKey = queryKeys.organizationContentPosts(organizationId);
    queryClient.setQueryData<ContentPostDto>(
      queryKeys.organizationContentPost(organizationId, post.id),
      post,
    );
    queryClient.setQueryData<ContentPostSummaryDto[]>(listKey, (posts) => withPost(post, posts));
    await Promise.all([
      queryClient.invalidateQueries({ exact: true, queryKey: listKey }),
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
    ]);
  };
}
