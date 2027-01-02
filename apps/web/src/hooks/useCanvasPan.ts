"use client";

import { useEffect, useRef, type PointerEvent, type RefObject } from "react";

interface HeldPoint {
  hasMoved: boolean;
  left: number;
  top: number;
  x: number;
  y: number;
}

interface UseCanvasPanOptions {
  onPress?: () => void;
  ref: RefObject<HTMLElement | null>;
}

const MOVE_AFTER_PX = 3;
const ZOOM_GESTURES = ["gesturestart", "gesturechange"] as const;

function stopZoom(event: Event): void {
  event.preventDefault();
}

function stopWheelZoom(event: WheelEvent): void {
  if (event.ctrlKey) {
    event.preventDefault();
  }
}

function isOnCanvas(canvas: HTMLElement, target: EventTarget): boolean {
  return (
    target instanceof Element &&
    canvas.contains(target) &&
    target.closest("button, [data-step]") === null
  );
}

export function useCanvasPan({ onPress, ref }: Readonly<UseCanvasPanOptions>) {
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

  return {
    onPointerCancel: () => {
      heldRef.current = null;
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const { button, clientX: x, clientY: y, currentTarget, pointerId, target } = event;

      if (button !== 0 || !isOnCanvas(currentTarget, target)) {
        return;
      }

      if (event.pointerType !== "touch") {
        currentTarget.setPointerCapture(pointerId);
      }

      const { scrollLeft, scrollTop } = currentTarget;
      heldRef.current = { hasMoved: false, left: scrollLeft + x, top: scrollTop + y, x, y };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const { clientX, clientY, currentTarget, pointerType } = event;
      const { current: held } = heldRef;

      if (held === null) {
        return;
      }

      held.hasMoved ||= Math.hypot(clientX - held.x, clientY - held.y) >= MOVE_AFTER_PX;

      if (held.hasMoved && pointerType !== "touch") {
        currentTarget.scrollTo(held.left - clientX, held.top - clientY);
      }
    },
    onPointerUp: () => {
      const isPress = heldRef.current?.hasMoved === false;
      heldRef.current = null;

      if (isPress) {
        onPress?.();
      }
    },
  };
}
