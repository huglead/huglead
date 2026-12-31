"use client";

import { time } from "@huglead/shared/constants";
import { type MenuPanelSide, prefersReducedMotion } from "@huglead/ui";
import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { menuPlacement, menuRowAfterKey } from "../lib/menu-placement";
import { type CopyOutcome, useCopyText } from "./useCopyText";
import { useMenu } from "./useMenu";

const COPIED_FOR_MS = 2 * time.ONE_SECOND;
const PHONE_QUERY = "(width < 40rem)";

export const connectMenuMessages: Record<CopyOutcome, string> = {
  copied: "Copied",
  idle: "",
  refused: "Your browser blocked copying. The prompt is selected, so copy it by hand.",
};

interface UseConnectMenuOptions {
  initiallyOpen?: boolean;
  onOpen?: () => void;
  opensUpwards?: boolean;
}

function cookieBannerHeight(): number {
  const height = getComputedStyle(document.documentElement).getPropertyValue("--consent-height");

  return Number.parseFloat(height) || 0;
}

export function useConnectMenu<TButton extends HTMLElement>({
  initiallyOpen = false,
  onOpen,
  opensUpwards = true,
}: UseConnectMenuOptions = {}) {
  const { buttonRef, close, containerRef, open, setOpen } = useMenu<TButton>({ initiallyOpen });
  const [side, setSide] = useState<MenuPanelSide>("bottom");
  const { copy, outcome, textRef } = useCopyText<HTMLDivElement>({ copiedForMs: COPIED_FOR_MS });
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (outcome === "refused") {
      panelRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [outcome]);

  const menuRows = () =>
    Array.from(panelRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);

  const placeMenu = () => {
    const button = buttonRef.current;
    const panel = panelRef.current;

    if (button === null || panel === null) {
      return;
    }

    const isPhone = window.matchMedia(PHONE_QUERY).matches;
    const { bottom, top } = button.getBoundingClientRect();
    const placement = menuPlacement({
      buttonBottom: bottom,
      buttonTop: top,
      menuHeight: panel.offsetHeight,
      opensUpwards: opensUpwards && !isPhone,
      viewportHeight: window.innerHeight - (isPhone || !opensUpwards ? cookieBannerHeight() : 0),
    });

    setSide(placement.side);
    menuRows()[0]?.focus({ preventScroll: true });

    if (placement.scrollBy > 0) {
      window.scrollBy({
        behavior: prefersReducedMotion() ? "instant" : "smooth",
        top: placement.scrollBy,
      });
    }
  };

  const placeOpenedMenu = useEffectEvent(placeMenu);

  useEffect(() => {
    if (initiallyOpen) {
      placeOpenedMenu();
    }
  }, [initiallyOpen]);

  const openMenu = () => {
    flushSync(() => setOpen(true));
    placeMenu();
    onOpen?.();
  };

  const toggle = () => {
    if (open) {
      close();
    } else {
      openMenu();
    }
  };

  const handleButtonKeyDown = (event: KeyboardEvent) => {
    if (event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      openMenu();
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      close();
      return;
    }

    const items = menuRows();
    const current = items.findIndex((item) => item === document.activeElement);

    if (event.key === " " && items[current] instanceof HTMLAnchorElement) {
      event.preventDefault();
      items[current].click();
      return;
    }

    const next = menuRowAfterKey(event.key, current, items.length);

    if (next !== null) {
      event.preventDefault();
      items[next]?.focus();
    }
  };

  const focusRow = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
  };

  return {
    buttonRef,
    close,
    containerRef,
    copy,
    focusRow,
    handleButtonKeyDown,
    handleMenuKeyDown,
    open,
    outcome,
    panelRef,
    side,
    textRef,
    toggle,
  };
}
