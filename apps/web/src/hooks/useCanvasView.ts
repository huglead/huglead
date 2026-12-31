"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  canvasPlane,
  firstView,
  type CanvasPlane,
  type CanvasSize,
  type CanvasView,
} from "../lib/sequence-canvas";
import type { SequenceLayout } from "../lib/sequence-layout";

const lastViews = new Map<string, CanvasView>();

interface UseCanvasViewResult {
  plane: CanvasPlane | null;
  ref: RefObject<HTMLDivElement | null>;
}

function sizeOf({ clientHeight, clientWidth }: HTMLElement): CanvasSize {
  return { height: clientHeight, width: clientWidth };
}

export function useCanvasView(campaignId: string, layout: SequenceLayout): UseCanvasViewResult {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<CanvasSize | null>(null);
  const plane = size === null ? null : canvasPlane(size, layout);
  const axis = plane?.axis ?? null;
  const top = plane?.top ?? null;
  const shownRef = useRef<CanvasView | null>(null);

  useLayoutEffect(() => {
    const canvas = ref.current;

    if (canvas === null) {
      return undefined;
    }

    const measure = () => setSize(sizeOf(canvas));
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(canvas);

    return () => {
      const shown = shownRef.current;
      observer.disconnect();

      if (shown !== null) {
        lastViews.set(campaignId, {
          left: canvas.scrollLeft - shown.left,
          top: canvas.scrollTop - shown.top,
        });
        shownRef.current = null;
      }
    };
  }, [campaignId]);

  useLayoutEffect(() => {
    const canvas = ref.current;

    if (canvas === null || axis === null || top === null) {
      return;
    }

    const shown = shownRef.current;
    const view =
      shown === null
        ? (lastViews.get(campaignId) ?? firstView(sizeOf(canvas)))
        : { left: canvas.scrollLeft - shown.left, top: canvas.scrollTop - shown.top };

    canvas.scrollTo(axis + view.left, top + view.top);
    shownRef.current = { left: axis, top };
  }, [axis, campaignId, top]);

  return { plane, ref };
}
