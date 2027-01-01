"use client";

import { prefersReducedMotion } from "@huglead/ui";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  canvasPlane,
  firstView,
  roomBesidePanel,
  viewOn,
  viewWith,
  type CanvasPlane,
  type CanvasSize,
  type CanvasView,
  type FocusedCard,
} from "../lib/sequence-canvas";
import type { SequenceLayout } from "../lib/sequence-layout";

const lastViews = new Map<string, CanvasView>();
const SHEET_SCREEN = "(width < 40rem)";

export interface CanvasFocus extends FocusedCard {
  key: string;
}

interface UseCanvasViewOptions {
  campaignId: string;
  canvasRef: RefObject<HTMLElement | null>;
  focus?: CanvasFocus | null;
  hasPanel?: boolean;
  layout: SequenceLayout;
  startsAtFocus?: boolean;
}

function sizeOf({ clientHeight, clientWidth }: HTMLElement): CanvasSize {
  return { height: clientHeight, width: clientWidth };
}

export function useCanvasView({
  campaignId,
  canvasRef,
  focus = null,
  hasPanel = false,
  layout,
  startsAtFocus = false,
}: UseCanvasViewOptions): CanvasPlane | null {
  const [size, setSize] = useState<CanvasSize | null>(null);
  const plane = size === null ? null : canvasPlane(size, layout);
  const axis = plane?.axis ?? null;
  const top = plane?.top ?? null;
  const shownRef = useRef<CanvasView | null>(null);
  const focusedRef = useRef<string | null>(null);
  const hasFocusedRef = useRef(false);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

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
  }, [campaignId, canvasRef]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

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
  }, [axis, campaignId, canvasRef, top]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null || axis === null || top === null) {
      return;
    }

    const isShown = focusedRef.current === (focus?.key ?? null);
    focusedRef.current = focus?.key ?? null;

    if (focus === null || isShown) {
      return;
    }

    const size = sizeOf(canvas);
    const room = hasPanel ? roomBesidePanel(size, matchMedia(SHEET_SCREEN).matches) : size;
    const shown = { left: canvas.scrollLeft - axis, top: canvas.scrollTop - top };
    const isStart = startsAtFocus && !hasFocusedRef.current;
    const view = isStart ? viewOn(focus, room) : viewWith(focus, shown, room);
    hasFocusedRef.current = true;
    canvas.scrollTo({
      behavior: prefersReducedMotion() ? "instant" : "smooth",
      left: axis + view.left,
      top: top + view.top,
    });
  }, [axis, canvasRef, focus, hasPanel, startsAtFocus, top]);

  return plane;
}
