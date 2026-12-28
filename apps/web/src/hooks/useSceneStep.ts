"use client";

import { createContext, useContext, useLayoutEffect } from "react";
import type { SceneStep } from "../components/living-range/steps";

type ShowStep = (step: SceneStep) => void;

export const SceneStepContext = createContext<ShowStep | null>(null);

export function useSceneStep(step: SceneStep): void {
  const show = useContext(SceneStepContext);

  useLayoutEffect(() => show?.(step), [show, step]);
}
