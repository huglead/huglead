"use client";

import type { ContentPostDto, NewsStoryDto } from "@huglead/shared/dtos";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useStorePost } from "./useStorePost";

interface NewPost {
  scheduledAt: string;
  story: NewsStoryDto;
}

interface UseCreatePostInput {
  onCreated: (post: ContentPostDto, story: NewsStoryDto) => void;
  onRefused: (err: Error, story: NewsStoryDto) => void;
  organizationId: string;
}

interface UseCreatePostResult {
  create: (post: NewPost) => void;
  isCreatingFrom: (storyId: string) => boolean;
}

export function useCreatePost({
  onCreated,
  onRefused,
  organizationId,
}: UseCreatePostInput): UseCreatePostResult {
  const apiClient = useApiClient();
  const storePost = useStorePost(organizationId);
  const [storyIds, setStoryIds] = useState<readonly string[]>([]);

  const { mutate: create } = useMutation<ContentPostDto, Error, NewPost>({
    mutationFn: async ({ scheduledAt, story }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts.$post({
            param: { organizationId },
            json: { scheduledAt, storyId: story.id },
          }),
        "Failed to start writing",
      );

      return body.data;
    },
    onMutate: ({ story }) => setStoryIds((ids) => [...ids, story.id]),
    onSuccess: (post, { story }) => {
      void storePost(post);
      onCreated(post, story);
    },
    onError: (err, { story }) => onRefused(err, story),
    onSettled: (_post, _err, { story }) =>
      setStoryIds((ids) => ids.filter((id) => id !== story.id)),
  });

  return { create, isCreatingFrom: (storyId) => storyIds.includes(storyId) };
}
