"use client";

import { useEffect, useRef, type RefObject } from "react";

/** Pressing a button can put another one in its place: whoever pressed it goes on at that one. */
export function useHandedFocus(
  pressedRef: RefObject<boolean>,
  isBusy: boolean,
): RefObject<HTMLButtonElement | null> {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isBusy || !pressedRef.current) {
      return;
    }

    pressedRef.current = false;

    if (document.activeElement === document.body) {
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, [isBusy, pressedRef]);

  return buttonRef;
}
