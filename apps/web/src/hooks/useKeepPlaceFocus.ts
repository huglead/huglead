"use client";

import { type RefCallback, type RefObject, useCallback, useRef } from "react";

interface KeepPlaceFocus<T extends HTMLElement> {
  elementRef: RefCallback<T>;
  placeRef: RefObject<HTMLDivElement | null>;
}

export function useKeepPlaceFocus<T extends HTMLElement>(): KeepPlaceFocus<T> {
  const placeRef = useRef<HTMLDivElement>(null);
  const elementRef = useCallback((element: T | null) => {
    if (element === null) {
      return;
    }

    if (document.activeElement === placeRef.current) {
      element.focus({ preventScroll: true });
    }

    return () => {
      if (document.activeElement === element) {
        placeRef.current?.focus({ preventScroll: true });
      }
    };
  }, []);

  return { elementRef, placeRef };
}
