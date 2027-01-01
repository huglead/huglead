"use client";

import type { SequenceStep } from "@huglead/shared/dtos";
import { entryOf, isLocked, type LockedSteps } from "@huglead/shared/sequence";
import { prefersReducedMotion } from "@huglead/ui";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { CanvasPlane } from "../lib/sequence-canvas";
import {
  edgeSpeed,
  hasMoved,
  holdStep,
  movedTo,
  nearestSpot,
  nextSpot,
  placeText,
  type HeldStep,
} from "../lib/sequence-drag";
import type { MeasureText } from "../lib/sequence-layout";

const START_AFTER_PX = 5;
const TOUCH_SLOP_PX = 9;
const HOLD_MS = 260;
const LANDING_MS = 170;
const TICK_MS = 8;
const LATE_CLICK_MS = 100;
const DRAGGING = "data-sort-dragging";

const ARROWS: Readonly<Record<string, -1 | 1>> = {
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -1,
};

interface Point {
  x: number;
  y: number;
}

export interface StepCopy {
  height: number;
  left: number;
  top: number;
  width: number;
}

export interface StepDrag {
  copy: StepCopy | null;
  held: HeldStep;
  isLanding: boolean;
}

interface Press extends Point {
  card: HTMLElement;
  id: string;
  isTouch: boolean;
}

interface UseStepDragOptions {
  canvasRef: RefObject<HTMLElement | null>;
  copyRef: RefObject<HTMLElement | null>;
  locked: LockedSteps;
  measureText: MeasureText;
  onDrop: (steps: readonly SequenceStep[]) => void;
  steps: readonly SequenceStep[];
}

interface UseStepDragResult {
  drag: StepDrag | null;
  lift: (id: string) => void;
  press: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  showOn: (plane: CanvasPlane | null) => void;
  spoken: string;
}

function isOnCard(card: HTMLElement, target: EventTarget): boolean {
  return (
    target instanceof Element && card.contains(target) && target.closest("[aria-haspopup]") === null
  );
}

function ignoreNextClick(): void {
  const listeners = new AbortController();
  window.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, signal: listeners.signal },
  );
  setTimeout(() => listeners.abort(), LATE_CLICK_MS);
}

export function useStepDrag({
  canvasRef,
  copyRef,
  locked,
  measureText,
  onDrop,
  steps,
}: Readonly<UseStepDragOptions>): UseStepDragResult {
  const [drag, setDrag] = useState<StepDrag | null>(null);
  const [spoken, setSpoken] = useState("");
  const dragRef = useRef<StepDrag | null>(null);
  const gestureRef = useRef<AbortController | null>(null);
  const planeRef = useRef<CanvasPlane | null>(null);
  const pointerRef = useRef<Point>({ x: 0, y: 0 });
  const pressRef = useRef<Press | null>(null);
  const optionsRef = useRef({ locked, measureText, onDrop, steps });

  useLayoutEffect(() => {
    optionsRef.current = { locked, measureText, onDrop, steps };
  }, [locked, measureText, onDrop, steps]);

  const moves = useMemo(() => {
    const update = (next: StepDrag | null) => {
      dragRef.current = next;
      setDrag(next);
    };

    const endGesture = () => {
      gestureRef.current?.abort();
      gestureRef.current = null;
      pressRef.current = null;
      document.documentElement.removeAttribute(DRAGGING);
    };

    const hold = (id: string): HeldStep | null => {
      const { locked: passed, measureText: measure, steps: current } = optionsRef.current;
      const entry = entryOf(current, id);
      return entry === null ? null : holdStep(current, entry, passed, measure);
    };

    const cancel = () => {
      endGesture();

      if (dragRef.current !== null) {
        update(null);
      }
    };

    const finish = () => {
      const { current } = dragRef;
      endGesture();
      dragRef.current = null;

      if (current !== null && hasMoved(current.held)) {
        optionsRef.current.onDrop(current.held.spot.steps);
      }

      setDrag(null);
    };

    const originOf = (): Point | null => {
      const { current: canvas } = canvasRef;
      const { current: plane } = planeRef;

      if (canvas === null || plane === null) {
        return null;
      }

      const { left, top } = canvas.getBoundingClientRect();
      return { x: left - canvas.scrollLeft + plane.axis, y: top - canvas.scrollTop + plane.top };
    };

    const follow = () => {
      const { current } = dragRef;
      const { current: press } = pressRef;
      const origin = originOf();

      if (current === null || current.copy === null || press === null || origin === null) {
        return;
      }

      const { copy, held } = current;
      const { x, y } = pointerRef.current;
      const next = movedTo(
        held,
        nearestSpot(held, {
          x: copy.left + x - press.x + copy.width / 2 - origin.x,
          y: copy.top + y - press.y + copy.height / 2 - origin.y,
        }),
      );

      if (next !== held) {
        update({ ...current, held: next });
      }
    };

    const placeCopy = () => {
      const { current } = dragRef;
      const { current: element } = copyRef;
      const { current: press } = pressRef;

      if (current === null || current.copy === null || element === null) {
        return;
      }

      const { copy, held, isLanding } = current;
      const origin = originOf();

      if (isLanding && origin !== null) {
        const { height, x, y } = held.spot;
        const left = origin.x + x - copy.width / 2 - copy.left;
        const top = origin.y + y - height / 2 - copy.top;
        element.style.translate = `${String(left)}px ${String(top)}px`;
      } else if (press !== null) {
        const { x, y } = pointerRef.current;
        element.style.translate = `${String(x - press.x)}px ${String(y - press.y)}px`;
      }
    };

    const scrollAtEdges = () => {
      const { current: canvas } = canvasRef;

      if (dragRef.current === null || dragRef.current.isLanding || canvas === null) {
        return;
      }

      const { bottom, left, right, top } = canvas.getBoundingClientRect();
      const { x, y } = pointerRef.current;
      const across = edgeSpeed(x, left, right);
      const down = edgeSpeed(y, top, bottom);

      if (across !== 0 || down !== 0) {
        canvas.scrollBy(across, down);
        follow();
      }

      requestAnimationFrame(scrollAtEdges);
    };

    const start = ({ card, id }: Press) => {
      const held = hold(id);

      if (held === null) {
        endGesture();
        return;
      }

      const { height, left, top, width } = card.getBoundingClientRect();
      getSelection()?.removeAllRanges();
      document.documentElement.setAttribute(DRAGGING, "");
      update({ copy: { height, left, top, width }, held, isLanding: false });
      follow();
      requestAnimationFrame(scrollAtEdges);
    };

    const land = (current: StepDrag) => {
      ignoreNextClick();

      if (prefersReducedMotion()) {
        finish();
        return;
      }

      endGesture();
      update({ ...current, held: { ...current.held, reason: null }, isLanding: true });
      setTimeout(finish, LANDING_MS);
    };

    const press = (event: ReactPointerEvent<HTMLElement>, id: string) => {
      const { button, clientX, clientY, currentTarget, pointerType, target } = event;

      if (
        button !== 0 ||
        dragRef.current !== null ||
        isLocked(optionsRef.current.locked, id) ||
        !isOnCard(currentTarget, target)
      ) {
        return;
      }

      endGesture();
      const gesture = new AbortController();
      const { signal } = gesture;
      const isTouch = pointerType === "touch";
      const pressed = { card: currentTarget, id, isTouch, x: clientX, y: clientY };
      gestureRef.current = gesture;
      pointerRef.current = { x: clientX, y: clientY };
      pressRef.current = pressed;

      if (isTouch) {
        const timer = setTimeout(() => {
          if ("vibrate" in navigator) {
            navigator.vibrate(TICK_MS);
          }

          start(pressed);
        }, HOLD_MS);
        signal.addEventListener("abort", () => clearTimeout(timer));
      }

      window.addEventListener(
        "pointermove",
        (move) => {
          const far = Math.hypot(move.clientX - clientX, move.clientY - clientY);
          pointerRef.current = { x: move.clientX, y: move.clientY };

          if (dragRef.current !== null) {
            placeCopy();
            follow();
          } else if (isTouch && far > TOUCH_SLOP_PX) {
            endGesture();
          } else if (!isTouch && far > START_AFTER_PX) {
            start(pressed);
          }
        },
        { signal },
      );
      window.addEventListener(
        "pointerup",
        () => {
          if (dragRef.current === null) {
            endGesture();
          } else {
            land(dragRef.current);
          }
        },
        { signal },
      );
      window.addEventListener("pointercancel", cancel, { signal });
      window.addEventListener(
        "keydown",
        (keyboard) => {
          if (dragRef.current !== null) {
            keyboard.stopPropagation();
            keyboard.preventDefault();

            if (keyboard.key === "Escape") {
              cancel();
              window.addEventListener("pointerup", ignoreNextClick, { once: true });
            }
          }
        },
        { capture: true, signal },
      );
    };

    const say = (words: string, held: HeldStep) => setSpoken(`${words} ${placeText(held)}`);

    const moveByKey = (current: StepDrag, by: -1 | 1) => {
      const spot = nextSpot(current.held, by);

      if (spot !== null) {
        const held = movedTo(current.held, spot);
        update({ ...current, held });
        say("Moved.", held);
      }
    };

    const handleKey = (event: KeyboardEvent) => {
      const { current } = dragRef;
      const { key } = event;
      const by = ARROWS[key];

      if (current === null) {
        return;
      }

      if (by !== undefined) {
        moveByKey(current, by);
      } else if (key === " " || key === "Enter" || key === "Tab") {
        say("Put down.", current.held);
        finish();
      } else if (key === "Escape") {
        cancel();
      }

      if (key !== "Tab") {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const lift = (id: string) => {
      const held = hold(id);

      if (held === null || dragRef.current !== null) {
        return;
      }

      endGesture();
      const gesture = new AbortController();
      const { signal } = gesture;
      gestureRef.current = gesture;
      window.addEventListener("keydown", handleKey, { capture: true, signal });
      window.addEventListener("pointerdown", finish, { capture: true, signal });
      update({ copy: null, held, isLanding: false });
      say("Picked up.", held);
    };

    return { cancel, lift, placeCopy, press };
  }, [canvasRef, copyRef]);

  const { cancel, lift, placeCopy, press } = moves;

  useEffect(() => cancel, [cancel, steps]);

  useEffect(() => {
    const { current: canvas } = canvasRef;

    if (canvas === null) {
      return undefined;
    }

    const listeners = new AbortController();
    const { signal } = listeners;
    canvas.addEventListener(
      "touchmove",
      (event) => {
        if (dragRef.current !== null) {
          event.preventDefault();
        }
      },
      { passive: false, signal },
    );
    canvas.addEventListener(
      "contextmenu",
      (event) => {
        if (dragRef.current !== null || pressRef.current?.isTouch === true) {
          event.preventDefault();
        }
      },
      { signal },
    );

    return () => listeners.abort();
  }, [canvasRef]);

  const showOn = useCallback(
    (plane: CanvasPlane | null) => {
      planeRef.current = plane;
      placeCopy();
    },
    [placeCopy],
  );

  return { drag, lift, press, showOn, spoken };
}
