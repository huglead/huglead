"use client";

import { useEffect, useEffectEvent, useRef, type FocusEvent, type SyntheticEvent } from "react";
import { useAfterPress } from "./useAfterPress";

export interface FieldArea {
  onBlur: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onPointerDown: (event: SyntheticEvent<HTMLElement>) => void;
}

type Press = "beside" | "closing" | "inside";

function isFocusNowhere(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

function hasOpenPopup(area: HTMLElement | null): boolean {
  return area !== null && area.querySelector('[aria-expanded="true"]') !== null;
}

export function useFieldArea(leave: () => void): FieldArea {
  const area = useRef<HTMLElement>(null);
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

  const goOutUnheard = useEffectEvent(() => {
    if (isInside.current) {
      goOut();
    }
  });

  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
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
