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

export function LandingAuthWarmup() {
  useEffect(() => {
    if (savesData()) {
      return undefined;
    }

    const listening = new AbortController();
    const onIntent = ({ target }: Event) => {
      if (leadsToAuth(target)) {
        listening.abort();
        warmUp("living-range", warmScene());
        warmUp("auth-heading-font", warmHeadingFont());
      }
    };

    for (const intent of INTENTS) {
      document.addEventListener(intent, onIntent, { passive: true, signal: listening.signal });
    }

    return () => listening.abort();
  }, []);

  return null;
}
