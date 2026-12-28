"use client";

import { routes } from "@huglead/shared/constants";
import { usePathname } from "next/navigation";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useResolvedTheme } from "../../hooks/useResolvedTheme";
import { SceneStepContext } from "../../hooks/useSceneStep";
import { sceneKeeper } from "./scene-keeper";
import { inksFor, type SceneInk, type SceneInks, type SceneStep, type SceneTheme } from "./steps";
import { washProperties } from "./wash";

type InkZone = keyof SceneInks;
type InkProperty = `--scene-${InkZone}-${SceneTheme}` | `--scene-ink-${InkZone}`;
type InkStyle = CSSProperties & Partial<Record<InkProperty, string>>;

const INK: Readonly<Record<SceneInk, string>> = {
  dark: "var(--color-scene-ink-dark)",
  light: "var(--color-scene-ink-light)",
};

function getServerInks(): SceneInks | null {
  return null;
}

/** The light of a page whose own step isn't known yet, as in the first html of log in. */
function firstStepOf(pathname: string): SceneStep {
  switch (pathname) {
    case routes.login:
      return "login";
    case routes.onboarding:
      return "website";
    default:
      return "auth";
  }
}

/** `scene-inks` in `globals.css` takes the first inks of the page's theme. The scene's own win. */
function inkStyle(step: SceneStep, inks: SceneInks | null): InkStyle {
  if (inks !== null) {
    return { "--scene-ink-ground": INK[inks.ground], "--scene-ink-sky": INK[inks.sky] };
  }

  const dark = inksFor(step, "dark");
  const light = inksFor(step, "light");

  return {
    "--scene-ground-dark": INK[dark.ground],
    "--scene-ground-light": INK[light.ground],
    "--scene-sky-dark": INK[dark.sky],
    "--scene-sky-light": INK[light.sky],
  };
}

interface LivingRangeBackdropProps {
  children: ReactNode;
  step: SceneStep | null;
}

/**
 * The scene behind a page. `null` is for a frame that stays while the pages inside it change: they
 * name their step with `useSceneStep`.
 */
export function LivingRangeBackdrop({ children, step }: Readonly<LivingRangeBackdropProps>) {
  const pathname = usePathname();
  const [pageStep, setPageStep] = useState<SceneStep | null>(null);
  const inks = useSyncExternalStore(sceneKeeper.subscribe, sceneKeeper.getInks, getServerInks);
  const theme = useResolvedTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const known = step ?? pageStep;
  const shown = known ?? firstStepOf(pathname);

  useLayoutEffect(() => sceneKeeper.setTheme(theme), [theme]);

  useLayoutEffect(() => {
    const host = hostRef.current;

    if (host === null) {
      return undefined;
    }

    sceneKeeper.enter(host);

    return () => sceneKeeper.leave(host);
  }, []);

  useLayoutEffect(() => sceneKeeper.show(known), [known]);

  return (
    <div className="contents scene-inks" style={inkStyle(shown, inks)}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-lvh scene-wash"
        ref={hostRef}
        style={washProperties(shown)}
      />
      <SceneStepContext value={setPageStep}>{children}</SceneStepContext>
    </div>
  );
}
