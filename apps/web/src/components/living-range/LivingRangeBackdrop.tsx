"use client";

import { routes } from "@huglead/shared/constants";
import { usePathname } from "next/navigation";
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useResolvedTheme } from "../../hooks/useResolvedTheme";
import { SceneStepContext } from "../../hooks/useSceneStep";
import type { SceneText, TextLook } from "./crossing";
import { sceneKeeper } from "./scene-keeper";
import { inksOn, type InkZone, type SceneInk, type SceneStep, type SceneTheme } from "./steps";
import { washFor, washHalosFor, washProperties } from "./wash";

type TextProperty = `--scene-${"halo" | "ink"}-${InkZone}-${SceneTheme}`;
type TextStyle = CSSProperties & Partial<Record<TextProperty, string>>;

const ZONES = ["ground", "sky", "top"] as const satisfies readonly InkZone[];

const INK: Readonly<Record<SceneInk, string>> = {
  dark: "var(--color-scene-ink-dark)",
  light: "var(--color-scene-ink-light)",
};

const LIGHT: Readonly<Record<InkZone, string>> = {
  ground: "var(--color-scene-mist)",
  sky: "var(--color-scene-glow)",
  top: "var(--color-scene-glow)",
};

function haloColour(zone: InkZone, { halo, ink }: TextLook): string {
  const tone = ink === "dark" ? LIGHT[zone] : "var(--color-scene-shade)";

  return halo === 0 ? "transparent" : `color-mix(in srgb, ${tone} ${100 * halo}%, transparent)`;
}

function firstStepOf(pathname: string): SceneStep {
  switch (pathname) {
    case routes.login:
    case routes.signup:
      return "login";
    case routes.onboarding:
      return "website";
    default:
      return "auth";
  }
}

function textOnWash(step: SceneStep): TextStyle {
  const style: TextStyle = {};

  for (const theme of ["light", "dark"] as const) {
    const wash = washFor(step, theme);
    const halos = washHalosFor(wash);
    const inks = inksOn(wash);

    for (const zone of ZONES) {
      style[`--scene-halo-${zone}-${theme}`] = haloColour(zone, {
        halo: halos[zone],
        ink: inks[zone],
      });
      style[`--scene-ink-${zone}-${theme}`] = INK[inks[zone]];
    }
  }

  return style;
}

function dress({ style }: HTMLElement, text: SceneText | null): void {
  for (const zone of ZONES) {
    if (text === null) {
      style.removeProperty(`--scene-halo-${zone}`);
      style.removeProperty(`--scene-ink-${zone}`);
    } else {
      style.setProperty(`--scene-halo-${zone}`, haloColour(zone, text[zone]));
      style.setProperty(`--scene-ink-${zone}`, INK[text[zone].ink]);
    }
  }
}

interface LivingRangeBackdropProps {
  children: ReactNode;
  step: SceneStep | null;
}

export function LivingRangeBackdrop({ children, step }: Readonly<LivingRangeBackdropProps>) {
  const pathname = usePathname();
  const [pageStep, setPageStep] = useState<SceneStep | null>(null);
  const theme = useResolvedTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const known = step ?? pageStep;
  const shown = known ?? firstStepOf(pathname);

  useLayoutEffect(() => sceneKeeper.setTheme(theme), [theme]);

  useLayoutEffect(() => {
    const page = pageRef.current;

    return page === null ? undefined : sceneKeeper.followText((text) => dress(page, text));
  }, []);

  useLayoutEffect(() => {
    const host = hostRef.current;

    if (host === null) {
      return undefined;
    }

    sceneKeeper.enter(host);

    return () => sceneKeeper.leave(host);
  }, []);

  useLayoutEffect(() => sceneKeeper.visit(pathname), [pathname]);

  useLayoutEffect(() => sceneKeeper.show(known), [known]);

  return (
    <div className="contents scene-text" ref={pageRef} style={textOnWash(shown)}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-lvh scene-wash to-auth-night"
        ref={hostRef}
        style={washProperties([washFor(shown, "light"), washFor(shown, "dark")])}
      />
      <SceneStepContext value={setPageStep}>{children}</SceneStepContext>
    </div>
  );
}
