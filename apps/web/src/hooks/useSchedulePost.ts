"use client";

import { time } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { dayAndTimeWithin } from "../lib/content-calendar";
import { type PostPress, scheduleProblem } from "../lib/content-sending";
import { forgetLanding } from "../lib/post-landing";
import { useApiClient } from "../providers/ApiClientProvider";
import { postPressOptions } from "./usePostPresses";
import { useReadPostAgain } from "./useReadPostAgain";
import { useStorePost } from "./useStorePost";

interface SchedulePress extends PostPress {
  isMove: boolean;
}

interface UseSchedulePostInput {
  onOpen: (postId: string) => void;
  onUndo: (post: ContentPostDto) => void;
  organizationId: string;
}

export function useSchedulePost({ onOpen, onUndo, organizationId }: UseSchedulePostInput) {
  const apiClient = useApiClient();
  const readAgain = useReadPostAgain(organizationId);
  const storePost = useStorePost(organizationId);

  const sayScheduled = (post: ContentPostDto) => {
    const at = dayAndTimeWithin(new Date(post.scheduledAt), new Date());

    toast.success(`Scheduled for ${at}`, {
      action: { label: "Undo", onClick: () => onUndo(post) },
      duration: time.TEN_SECONDS,
    });
  };

  return useMutation<ContentPostDto, Error, SchedulePress>({
    ...postPressOptions(organizationId),
    mutationFn: async ({ at: scheduledAt, postId }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.posts[":postId"].schedule.$post({
            param: { organizationId, postId },
            json: { scheduledAt },
          }),
        "Failed to schedule the post",
      );

      return body.data;
    },
    onSuccess: (post, { isMove }) => {
      void storePost(post);

      if (!isMove) {
        sayScheduled(post);
      }
    },
    onError: async (err, { at, isMove, postId }) => {
      const post = await readAgain(postId);

      if (post?.status === "scheduled" && post.scheduledAt === at) {
        if (!isMove) {
          sayScheduled(post);
        }

        return;
      }

      const problem = scheduleProblem(err, post?.versions ?? [], isMove);

      if (isMove) {
        toast.error(problem);
      } else {
        forgetLanding();
        toast.error(problem, { action: { label: "Open", onClick: () => onOpen(postId) } });
      }
    },
  });
}
