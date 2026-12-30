"use client";

import type { ContentPostDto, ContentPostSummaryDto } from "@huglead/shared/dtos";
import { useEffect, useEffectEvent, useRef } from "react";
import { hasReadyVersion, postProgress } from "../lib/content-posts";

interface UseWrittenPostsInput {
  isOpen: boolean;
  onLeftReady: (postId: string) => void;
  onWrittenElsewhere: (postId: string, isReady: boolean) => void;
  openPost: ContentPostDto | null;
  posts: readonly ContentPostSummaryDto[] | undefined;
}

interface UseWrittenPostsResult {
  forget: (postId: string) => void;
  watch: (postId: string) => void;
}

type Watched = "seen" | "unseen";

export function useWrittenPosts({
  isOpen,
  onLeftReady,
  onWrittenElsewhere,
  openPost,
  posts,
}: UseWrittenPostsInput): UseWrittenPostsResult {
  const watched = useRef(new Map<string, Watched>());

  const check = useEffectEvent((postId: string, seen: Watched) => {
    if (openPost?.id === postId) {
      if (hasReadyVersion(openPost)) {
        watched.current.set(postId, "seen");
      } else if (postProgress(openPost) === "failed") {
        watched.current.delete(postId);
      }

      return;
    }

    const post = posts?.find(({ id }) => id === postId);

    if (seen === "seen") {
      watched.current.delete(postId);

      if (!isOpen) {
        onLeftReady(postId);
      }
    } else if (post !== undefined && postProgress(post) !== "writing") {
      watched.current.delete(postId);
      onWrittenElsewhere(postId, postProgress(post) === "ready");
    }
  });

  useEffect(() => {
    for (const [postId, seen] of [...watched.current]) {
      check(postId, seen);
    }
  }, [isOpen, openPost, posts]);

  return {
    forget: (postId) => watched.current.delete(postId),
    watch: (postId) => watched.current.set(postId, "unseen"),
  };
}
