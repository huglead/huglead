"use client";

import { useCallback, useRef, type RefCallback } from "react";

export function useKeepElementFocus<T extends HTMLElement>(): RefCallback<T> {
  const hadFocus = useRef(false);

  return useCallback((element: T | null) => {
    if (element === null) {
      return;
    }

    if (hadFocus.current && document.activeElement === document.body) {
      element.focus({ preventScroll: true });
    }

    hadFocus.current = false;

    return () => {
      hadFocus.current = document.activeElement === element;
    };
  }, []);
}
