"use client";

import { time } from "@huglead/shared/constants";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { postHref, readPostId } from "../lib/post-address";

export interface PostAddress {
  leave: () => void;
  postId: string | null;
  show: (postId: string) => void;
}

function shownPostId(): string | null {
  return readPostId(new URLSearchParams(window.location.search));
}

export function usePostAddress(): PostAddress {
  const postId = readPostId(useSearchParams());
  const isPageBehind = useRef(false);

  // The page doesn't move behind the dialog, so going back has nothing to restore. The browser would
  // still do it, smoothly, and scroll away from the tile that was just brought into view.
  useEffect(() => {
    if (postId !== null) {
      return;
    }

    const timer = setTimeout(() => {
      window.history.scrollRestoration = "auto";
    }, time.ONE_SECOND);

    return () => clearTimeout(timer);
  }, [postId]);

  useEffect(
    () => () => {
      window.history.scrollRestoration = "auto";
    },
    [],
  );

  return {
    leave: () => {
      if (shownPostId() === null) {
        return;
      }

      if (isPageBehind.current) {
        isPageBehind.current = false;
        window.history.back();
      } else {
        window.history.replaceState(null, "", window.location.pathname);
      }
    },
    postId,
    show: (next) => {
      const href = postHref(window.location.pathname, next);

      if (shownPostId() === null) {
        isPageBehind.current = true;
        window.history.scrollRestoration = "manual";
        window.history.pushState(null, "", href);
      } else {
        window.history.replaceState(null, "", href);
      }
    },
  };
}
