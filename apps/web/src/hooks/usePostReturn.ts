"use client";

import { EASE_TRAVEL, prefersReducedMotion } from "@huglead/ui";
import { type RefObject, useEffect, useRef } from "react";
import { postHref } from "../lib/post-address";
import { forgetLanding, type PostLanding } from "../lib/post-landing";

const EDGE_PX = 72;
const FLIGHT_MS = 460;
const PULSE_MS = 1500;

interface UsePostReturnInput {
  landing: PostLanding | null;
  openedId: string | null;
  region: RefObject<HTMLElement | null>;
}

function findPost(region: HTMLElement | null, postId: string): HTMLElement | null {
  const href = postHref(window.location.pathname, postId);

  return region?.querySelector<HTMLElement>(`a[href="${CSS.escape(href)}"]`) ?? null;
}

function bringIntoView(post: HTMLElement): void {
  const { bottom, top } = post.getBoundingClientRect();

  if (top < EDGE_PX || bottom > window.innerHeight - EDGE_PX) {
    post.scrollIntoView({ behavior: "instant", block: "center" });
  }
}

function pulse(tile: HTMLElement): void {
  tile.animate(
    [
      { boxShadow: "0 0 0 3px var(--color-accent)" },
      { boxShadow: "0 0 0 3px var(--color-accent)", offset: 0.6 },
      { boxShadow: "0 0 0 3px transparent" },
    ],
    { duration: PULSE_MS },
  );
}

function flyTo(tile: HTMLElement, from: DOMRect): void {
  const to = tile.getBoundingClientRect();
  const flyer = document.createElement("div");
  const x = from.x + from.width / 2 - to.x - to.width / 2;
  const y = from.y + from.height / 2 - to.y - to.height / 2;

  flyer.setAttribute("aria-hidden", "true");
  flyer.inert = true;
  flyer.append(tile.cloneNode(true));
  Object.assign(flyer.style, {
    display: "grid",
    height: `${String(to.height)}px`,
    left: `${String(to.x)}px`,
    position: "fixed",
    top: `${String(to.y)}px`,
    width: `${String(to.width)}px`,
    zIndex: "90",
  });
  document.body.append(flyer);

  void flyer
    .animate(
      [
        { opacity: 0, transform: `translate(${String(x)}px, ${String(y)}px) scale(2.2)` },
        { offset: 0.25, opacity: 1 },
        { opacity: 1, transform: "none" },
      ],
      { duration: FLIGHT_MS, easing: EASE_TRAVEL },
    )
    .finished.finally(() => {
      flyer.remove();
      pulse(tile);
    });
}

export function usePostReturn({ landing, openedId, region }: UsePostReturnInput): void {
  const lastOpenedId = useRef(openedId);

  useEffect(() => {
    const leftId = lastOpenedId.current;
    lastOpenedId.current = openedId;

    const postId = landing?.postId ?? leftId;
    const post = openedId !== null || postId === null ? null : findPost(region.current, postId);

    if (post === null) {
      return;
    }

    const from = landing?.from ?? null;
    post.focus({ preventScroll: true });

    if (landing !== null) {
      forgetLanding();
    }

    // Leaving the post goes back in the history, and the browser then restores the old scroll position.
    requestAnimationFrame(() => {
      bringIntoView(post);

      if (from !== null && !prefersReducedMotion()) {
        flyTo(post, from);
      }
    });
  }, [landing, openedId, region]);
}
