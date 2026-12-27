"use client";

import { useEffect, useEffectEvent, useRef, type FocusEvent, type SyntheticEvent } from "react";
import { useAfterPress } from "./useAfterPress";

// For every element that a field is made of. A help text or a menu that opens from one of them
// belongs to it too, wherever it is in the document: React hands on its events.
export interface FieldArea {
  onBlur: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onPointerDown: (event: SyntheticEvent<HTMLElement>) => void;
}

// Where the last press began, or that it closes a popup of the field.
type Press = "beside" | "closing" | "inside";

function isFocusNowhere(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

function hasOpenPopup(area: HTMLElement | null): boolean {
  return area !== null && area.querySelector('[aria-expanded="true"]') !== null;
}

// Runs `leave` once a press, the focus or another window takes the user out of the field. A press
// that closes one of its popups does only that. When the focus is nowhere after it, or went away
// together with a popup, the user is still in the field, and what comes next decides.
// A label gives the focus back only with the click, so a press inside is waited for.
export function useFieldArea(leave: () => void): FieldArea {
  const area = useRef<HTMLElement>(null);
  // What had the focus in a popup outside of the area. It gives it back once it has faded out.
  const popup = useRef<HTMLElement>(null);
  const isInside = useRef(false);
  const press = useRef<Press>("beside");
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);

  const decide = () => {
    if (press.current === "closing" && isFocusNowhere()) {
      isInside.current = true;
    } else if (!isInside.current) {
      leave();
    }
  };

  const decideAfterPress = useAfterPress(decide);

  const goOut = () => {
    isInside.current = false;
    clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      if (press.current === "inside") {
        decideAfterPress();
      } else {
        decide();
      }
    });
  };

  // No blur tells of it when the focus went away together with a popup.
  const goOutUnheard = useEffectEvent(() => {
    if (isInside.current) {
      goOut();
    }
  });

  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
    // Before the field hears of the same press or focus.
    const first = { capture: true, signal };

    window.addEventListener(
      "pointerdown",
      () => {
        const isClosing = hasOpenPopup(area.current) || popup.current?.isConnected === true;
        press.current = isClosing ? "closing" : "beside";
      },
      first,
    );
    window.addEventListener(
      "mousedown",
      () => {
        if (press.current === "beside" && isFocusNowhere()) {
          goOutUnheard();
        }
      },
      first,
    );
    window.addEventListener("focusin", () => goOutUnheard(), first);
    window.addEventListener(
      "blur",
      () => {
        press.current = "beside";
        goOutUnheard();
      },
      { signal },
    );

    return () => {
      clearTimeout(settling.current);
      listeners.abort();
    };
  }, []);

  return {
    onBlur: goOut,
    onFocus: ({ currentTarget, target }) => {
      area.current = currentTarget;
      popup.current = currentTarget.contains(target) ? null : target;
      isInside.current = true;
    },
    onPointerDown: ({ currentTarget }) => {
      area.current = currentTarget;
      press.current = "inside";
    },
  };
}
