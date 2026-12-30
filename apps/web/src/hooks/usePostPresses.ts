"use client";

import { useMutationState } from "@tanstack/react-query";
import * as z from "zod";
import type { PostPress } from "../lib/content-sending";

const PostPressSchema = z.object({
  at: z.iso.datetime(),
  postId: z.string(),
  status: z.enum(["draft", "out", "scheduled"]),
});

export function postPressOptions(organizationId: string) {
  return {
    mutationKey: ["press-post", organizationId],
    scope: { id: `press-post:${organizationId}` },
  };
}

export function usePostPresses(organizationId: string): PostPress[] {
  return useMutationState({
    filters: { mutationKey: postPressOptions(organizationId).mutationKey, status: "pending" },
    select: ({ state: { variables } }) => PostPressSchema.parse(variables),
  });
}
