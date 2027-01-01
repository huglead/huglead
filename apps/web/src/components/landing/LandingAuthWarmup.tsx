"use client";

import { routes } from "@huglead/shared/constants";
import { useEffect } from "react";
import { reportError } from "../../lib/error-reporting";
import { runWhenLoadedAndIdle } from "../../lib/run-when-idle";
import { savesData } from "../../lib/saves-data";
import { resolveTheme } from "../../lib/theme";

const INTENTS = ["focusin", "pointerdown", "pointerover"] as const;
const NEAR_SCREEN_PX = 100;
const AUTH_PATHS: ReadonlySet<string> = new Set([routes.login, routes.signup]);

function authWay(target: EventTarget | null): HTMLAnchorElement | HTMLFormElement | null {
  const way =
    target instanceof Element
      ? target.closest<HTMLAnchorElement | HTMLFormElement>("a, form")
      : null;

  if (way === null) {
    return null;
  }

  const { pathname } = way instanceof HTMLFormElement ? new URL(way.action) : way;

  return AUTH_PATHS.has(pathname) ? way : null;
}

async function warmFirstStill(): Promise<void> {
  const { sceneKeeper } = await import("../living-range/scene-keeper");

  await sceneKeeper.warmFirstStill(resolveTheme());
}

async function warmScene(): Promise<void> {
  const { sceneKeeper } = await import("../living-range/scene-keeper");

  await sceneKeeper.warm(resolveTheme());
}

async function warmHeadingFont(): Promise<void> {
  const [family = ""] = getComputedStyle(document.body).fontFamily.split(",");

  await document.fonts.load(`600 1em ${family}`);
}

function warmUp(optional_widget: string, warming: Promise<void>): void {
  warming.catch((error: unknown) => reportError(error, { tags: { optional_widget } }));
}

function isUnseen(section: Element): boolean {
  const { bottom, top } = section.getBoundingClientRect();

  return bottom < -NEAR_SCREEN_PX || top > window.innerHeight + NEAR_SCREEN_PX;
}

function markUnseenSections(): void {
  const sections = [...document.querySelectorAll("main > *, footer")];
  const unseen = new Set(sections.filter(isUnseen));

  for (const section of sections) {
    section.toggleAttribute("data-unseen", unseen.has(section));
  }
}

export function LandingAuthWarmup() {
  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    const onLeave = ({ target, type }: Event) => {
      if (
        type === "submit" ? authWay(target) !== null : authWay(target) instanceof HTMLAnchorElement
      ) {
        markUnseenSections();
        window.addEventListener("scroll", markUnseenSections, { passive: true, signal });
      }
    };

    document.addEventListener("click", onLeave, { capture: true, passive: true, signal });
    document.addEventListener("submit", onLeave, { capture: true, passive: true, signal });

    return () => leaving.abort();
  }, []);

  useEffect(() => {
    if (savesData()) {
      return undefined;
    }

    const cancelFirstStill = runWhenLoadedAndIdle(() => warmUp("living-range", warmFirstStill()));
    const listening = new AbortController();
    const onIntent = ({ target }: Event) => {
      if (authWay(target) !== null) {
        listening.abort();
        warmUp("living-range", warmScene());
        warmUp("auth-heading-font", warmHeadingFont());
      }
    };

    for (const intent of INTENTS) {
      document.addEventListener(intent, onIntent, { passive: true, signal: listening.signal });
    }

    return () => {
      cancelFirstStill();
      listening.abort();
    };
  }, []);

  return null;
}
