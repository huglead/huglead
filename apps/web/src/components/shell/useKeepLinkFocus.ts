"use client";

import { useCallback, useRef, type RefCallback } from "react";

export function useKeepLinkFocus(): RefCallback<HTMLAnchorElement> {
  const hadFocus = useRef(false);

  return useCallback((link: HTMLAnchorElement | null) => {
    if (link === null) {
      return;
    }

    if (hadFocus.current && document.activeElement === document.body) {
      link.focus({ preventScroll: true });
    }

    hadFocus.current = false;

    return () => {
      hadFocus.current = document.activeElement === link;
    };
  }, []);
}
