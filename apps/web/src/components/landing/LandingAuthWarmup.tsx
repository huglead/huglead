"use client";

import { routes } from "@huglead/shared/constants";
import { useEffect } from "react";
import { reportError } from "../../lib/error-reporting";
import { savesData } from "../../lib/saves-data";
import { resolveTheme } from "../../lib/theme";

const INTENTS = ["focusin", "pointerdown", "pointerover"] as const;
const AUTH_PATHS: ReadonlySet<string> = new Set([routes.login, routes.signup]);

function leadsToAuth(target: EventTarget | null): boolean {
  const link = target instanceof Element ? target.closest("a") : null;

  return link !== null && AUTH_PATHS.has(link.pathname);
}

async function warmAuth(): Promise<void> {
  try {
    const { fontFamily } = getComputedStyle(document.body);
    const [{ sceneKeeper }] = await Promise.all([
      import("../living-range/scene-keeper"),
      document.fonts.load(`600 1em ${fontFamily}`),
    ]);

    await sceneKeeper.warm(resolveTheme());
  } catch (error) {
    reportError(error, { tags: { optional_widget: "living-range" } });
  }
}

export function LandingAuthWarmup() {
  useEffect(() => {
    if (savesData()) {
      return undefined;
    }

    const listening = new AbortController();
    const onIntent = ({ target }: Event) => {
      if (leadsToAuth(target)) {
        listening.abort();
        void warmAuth();
      }
    };

    for (const intent of INTENTS) {
      document.addEventListener(intent, onIntent, { passive: true, signal: listening.signal });
    }

    return () => listening.abort();
  }, []);

  return null;
}
