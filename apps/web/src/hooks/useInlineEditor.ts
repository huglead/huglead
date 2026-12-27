"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

interface InlineEditor {
  close: () => void;
  isOpen: boolean;
  open: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

export function useInlineEditor(fallbackRef?: RefObject<HTMLElement | null>): InlineEditor {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !isOpen) {
      (triggerRef.current ?? fallbackRef?.current)?.focus({ preventScroll: true });
    }

    wasOpen.current = isOpen;
  }, [fallbackRef, isOpen]);

  return {
    close: () => setIsOpen(false),
    isOpen,
    open: () => setIsOpen(true),
    triggerRef,
  };
}
