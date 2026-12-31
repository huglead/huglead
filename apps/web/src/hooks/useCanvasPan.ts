"use client";

import { useEffect, useRef, type PointerEvent, type RefObject } from "react";

interface HeldPoint {
  left: number;
  top: number;
}

const ZOOM_GESTURES = ["gesturestart", "gesturechange"] as const;

function stopZoom(event: Event): void {
  event.preventDefault();
}

function stopWheelZoom(event: WheelEvent): void {
  if (event.ctrlKey) {
    event.preventDefault();
  }
}

export function useCanvasPan(ref: RefObject<HTMLElement | null>) {
  const heldRef = useRef<HeldPoint | null>(null);

  useEffect(() => {
    const canvas = ref.current;

    if (canvas === null) {
      return undefined;
    }

    canvas.addEventListener("wheel", stopWheelZoom, { passive: false });
    ZOOM_GESTURES.forEach((type) => canvas.addEventListener(type, stopZoom));

    return () => {
      canvas.removeEventListener("wheel", stopWheelZoom);
      ZOOM_GESTURES.forEach((type) => canvas.removeEventListener(type, stopZoom));
    };
  }, [ref]);

  const release = () => {
    heldRef.current = null;
  };

  return {
    onPointerCancel: release,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const { button, clientX, clientY, currentTarget, pointerId, pointerType } = event;

      if (pointerType === "touch" || button !== 0) {
        return;
      }

      currentTarget.setPointerCapture(pointerId);
      heldRef.current = {
        left: currentTarget.scrollLeft + clientX,
        top: currentTarget.scrollTop + clientY,
      };
    },
    onPointerMove: ({ clientX, clientY, currentTarget }: PointerEvent<HTMLElement>) => {
      if (heldRef.current !== null) {
        currentTarget.scrollTo(heldRef.current.left - clientX, heldRef.current.top - clientY);
      }
    },
    onPointerUp: release,
  };
}
