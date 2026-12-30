"use client";

import { queryKeys, routes } from "@huglead/shared/constants";
import type { ContentPostDto, ContentPostSummaryDto, NewsStoryDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isMissing } from "../lib/api-response";
import type { ActiveContent } from "../lib/content-accounts";
import {
  needsContentAccount,
  type PostNeighbours,
  postNeighbours,
  storyProgress,
  type StoryProgress,
  writingProblem,
} from "../lib/content-posts";
import { withPress, withPresses } from "../lib/content-sending";
import { postHref } from "../lib/post-address";
import { landPost } from "../lib/post-landing";
import { nextFreeTime, timeOfPost } from "../lib/post-times";
import { leaveFreely, leaveOnceSure } from "../lib/unsaved-changes";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { useContentPost } from "./useContentPost";
import { useContentPosts } from "./useContentPosts";
import { useCreatePost } from "./useCreatePost";
import { useDiscardPost } from "./useDiscardPost";
import { usePostAddress } from "./usePostAddress";
import { usePostPresses } from "./usePostPresses";
import { usePublishPost } from "./usePublishPost";
import { useSchedulePost } from "./useSchedulePost";
import { useSentPosts } from "./useSentPosts";
import { useUnschedulePost } from "./useUnschedulePost";
import { useWrittenPosts } from "./useWrittenPosts";

interface Asking {
  pathname: string;
  storyId: string;
}

interface AskedPost {
  postId: string | null;
  story: NewsStoryDto;
}

export interface OpenedPost {
  error: Error | null;
  id: string | null;
  post: ContentPostDto | null;
  reload: () => void;
  story: NewsStoryDto | null;
}

type ShownPost = Pick<ContentPostSummaryDto, "id" | "scheduledAt" | "status">;

export interface PostDesk {
  changeTime: (post: ShownPost, at: Date, onSettled?: () => void) => void;
  close: () => void;
  discard: (postId: string) => void;
  generate: (story: NewsStoryDto) => void;
  neighbours: PostNeighbours;
  open: (postId: string) => void;
  opened: OpenedPost | null;
  posts: ContentPostSummaryDto[] | undefined;
  publish: (postId: string, from: DOMRect | null) => void;
  progressOf: (storyId: string) => StoryProgress;
  reloadPosts: (() => void) | null;
  schedule: (post: ShownPost, from: DOMRect | null) => void;
  stopWaiting: () => void;
  timeOf: (post: ShownPost, now: Date) => Date;
  unschedule: (post: ShownPost) => void;
  waitingStory: NewsStoryDto | null;
}

export function usePostDesk(content: ActiveContent, page: "freeContent" | "news"): PostDesk {
  const { id: organizationId, slug } = useActiveOrganization();
  const queryClient = useQueryClient();
  const router = useRouter();
  const address = usePostAddress();
  const [asked, setAsked] = useState<AskedPost | null>(null);
  const [waitingStory, setWaitingStory] = useState<NewsStoryDto | null>(null);
  const [pickedTimes, setPickedTimes] = useState<ReadonlyMap<string, Date>>(new Map());
  const asking = useRef<Asking | null>(null);
  const postsQuery = useContentPosts(organizationId);
  const presses = usePostPresses(organizationId);
  const posts = postsQuery.data && withPresses(postsQuery.data, presses);
  const postId = asked === null ? address.postId : asked.postId;
  const { data, error, refetch } = useContentPost(organizationId, postId);
  const post = data === undefined || isMissing(error) ? null : withPress(data, presses);
  const neighbours = postNeighbours(postId, posts);
  const isOpen = asked !== null || postId !== null;
  const freeContentHref = routes.organizationFreeContent(slug);
  const pageHref = page === "news" ? routes.organizationNews(slug) : freeContentHref;

  useContentPost(organizationId, post === null ? null : neighbours.next);
  useContentPost(organizationId, post === null ? null : neighbours.previous);

  useEffect(
    () => () => {
      asking.current = null;
    },
    [],
  );

  if (asked !== null && asked.postId !== null && asked.postId === address.postId) {
    setAsked(null);
  }

  const showOn = (href: string, shownId: string) =>
    router.push(postHref(href, shownId), { scroll: false });
  const openLink = (shownId: string) => ({
    label: "Open",
    onClick: () => showOn(pageHref, shownId),
  });

  const { forget, watch } = useWrittenPosts({
    isOpen,
    onLeftReady: () => {
      if (page === "news") {
        toast.success("Saved in drafts", {
          action: { label: "See drafts", onClick: () => router.push(freeContentHref) },
        });
      }
    },
    onWrittenElsewhere: (writtenId, isReady) => {
      const action = openLink(writtenId);

      if (isReady) {
        toast.success("Your post is in drafts", { action });
      } else {
        toast.error("Huglead couldn't write your post.", { action });
      }
    },
    openPost: post,
    posts,
  });

  const readContentAgain = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) });

  useSentPosts(postsQuery.data, (sentId, { line, tone }) => {
    toast[tone](line, tone === "success" ? undefined : { action: openLink(sentId) });

    // An account may have signed out since the page was opened.
    if (tone !== "success") {
      void readContentAgain();
    }
  });

  const stopAsking = () => {
    asking.current = null;
    setAsked(null);
  };

  const { create, isCreatingFrom } = useCreatePost({
    onCreated: ({ id }, story) => {
      watch(id);

      if (asking.current?.storyId === story.id) {
        const { pathname } = asking.current;
        asking.current = null;
        setAsked({ postId: id, story });

        if (pathname === window.location.pathname) {
          address.show(id);
        }
      }
    },
    onRefused: (err, story) => {
      if (asking.current?.storyId === story.id) {
        stopAsking();
      }

      if (needsContentAccount(err)) {
        setWaitingStory(story);
      } else {
        toast.error(writingProblem(err));
      }

      void readContentAgain();
    },
    organizationId,
  });
  const { mutate: discard } = useDiscardPost(organizationId);
  const onOpen = (refusedId: string) => showOn(freeContentHref, refusedId);
  const { mutate: publish } = usePublishPost({ onOpen, organizationId });
  const { mutate: takeBack } = useUnschedulePost(organizationId);

  const pickTime = (pickedId: string, at: Date) => {
    setPickedTimes((times) => new Map(times).set(pickedId, at));
  };

  const unschedule = ({ id, scheduledAt }: ShownPost) => {
    pickTime(id, new Date(scheduledAt));
    takeBack({ at: scheduledAt, postId: id, status: "draft" });
  };

  const { mutate: schedule } = useSchedulePost({ onOpen, onUndo: unschedule, organizationId });

  const timeOf = (one: ShownPost, now: Date) =>
    timeOfPost(one, { now, picked: pickedTimes.get(one.id), posts });

  const showOnCalendar = (sentId: string, from: DOMRect | null) => {
    leaveFreely();
    forget(sentId);
    landPost({ from, postId: sentId });

    if (page === "news") {
      router.replace(freeContentHref);
    } else {
      stopAsking();
      address.leave();
    }
  };

  return {
    changeTime: ({ id, status }, at, onSettled) => {
      if (status === "draft") {
        pickTime(id, at);
      } else {
        schedule(
          { at: at.toISOString(), isMove: true, postId: id, status: "scheduled" },
          { onSettled },
        );
      }
    },
    close: () => {
      leaveOnceSure(() => {
        stopAsking();
        address.leave();
      });
    },
    discard: (discardedId) => {
      leaveFreely();
      forget(discardedId);
      discard(discardedId);
      address.leave();
    },
    generate: (story) => {
      leaveOnceSure(() => {
        if (content.accounts.length === 0) {
          setWaitingStory(story);
          return;
        }

        setWaitingStory(null);
        asking.current = { pathname: window.location.pathname, storyId: story.id };
        setAsked({ postId: null, story });
        create({ scheduledAt: nextFreeTime(new Date(), posts).toISOString(), story });
      });
    },
    neighbours,
    open: (openedId) => {
      leaveOnceSure(() => {
        stopAsking();
        address.show(openedId);
      });
    },
    opened: isOpen
      ? {
          error,
          id: postId,
          post,
          reload: () => void refetch(),
          story: asked?.story ?? post?.story ?? null,
        }
      : null,
    posts,
    progressOf: (storyId) => (isCreatingFrom(storyId) ? "writing" : storyProgress(storyId, posts)),
    publish: (sentId, from) => {
      showOnCalendar(sentId, from);
      publish({ at: new Date().toISOString(), postId: sentId, status: "out" });
    },
    reloadPosts: postsQuery.isError ? () => void postsQuery.refetch() : null,
    schedule: (one, from) => {
      const at = timeOf(one, new Date());
      showOnCalendar(one.id, from);
      schedule({ at: at.toISOString(), isMove: false, postId: one.id, status: "scheduled" });
    },
    stopWaiting: () => setWaitingStory(null),
    timeOf,
    unschedule,
    waitingStory,
  };
}
