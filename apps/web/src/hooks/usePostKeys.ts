"use client";

import { type RefObject, useEffect, useEffectEvent } from "react";
import type { PostNeighbours } from "../lib/content-posts";
import { shouldIgnoreKey } from "../lib/should-ignore-key";

function isForSheet(target: EventTarget | null, sheet: HTMLElement | null): boolean {
  const isInDialog =
    target instanceof Node && sheet?.closest('[role="dialog"]')?.contains(target) === true;

  return isInDialog || target === document.body;
}

export function usePostKeys(
  sheetRef: RefObject<HTMLElement | null>,
  { next, previous }: PostNeighbours,
  onStep: (postId: string) => void,
): void {
  const step = useEffectEvent((event: KeyboardEvent) => {
    const isModified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    const postId = new Map([
      ["ArrowLeft", previous],
      ["ArrowRight", next],
    ]).get(event.key);

    if (
      postId &&
      !isModified &&
      !shouldIgnoreKey(event.target) &&
      isForSheet(event.target, sheetRef.current)
    ) {
      event.preventDefault();
      onStep(postId);
    }
  });

  useEffect(() => {
    const listeners = new AbortController();
    window.addEventListener("keydown", (event) => step(event), { signal: listeners.signal });

    return () => listeners.abort();
  }, []);
}
