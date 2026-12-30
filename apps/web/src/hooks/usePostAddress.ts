"use client";

import { useSearchParams } from "next/navigation";
import { useRef } from "react";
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
        window.history.pushState(null, "", href);
      } else {
        window.history.replaceState(null, "", href);
      }
    },
  };
}
