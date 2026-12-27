"use client";

import { type RefObject, useEffect, useRef } from "react";

/** Takes the keyboard back to a region when the row that opened its panel is no longer there. */
export function useReturnFocus(region: RefObject<HTMLElement | null>, isPanelOpen: boolean): void {
  const wasPanelOpen = useRef(isPanelOpen);

  useEffect(() => {
    const { current } = region;

    if (
      wasPanelOpen.current &&
      !isPanelOpen &&
      current?.contains(document.activeElement) !== true
    ) {
      current?.focus({ preventScroll: true });
    }

    wasPanelOpen.current = isPanelOpen;
  }, [isPanelOpen, region]);
}
