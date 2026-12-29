import "@web/app/fonts";
import { MotionGlobalConfig } from "motion/react";
import { DEMO_NOW } from "./fixtures/clock";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Stops the clock and the app's animations. Call it once, before anything is drawn. */
export function setUpPage(): void {
  const matchMedia = window.matchMedia.bind(window);

  window.matchMedia = (query) => matchMedia(query === REDUCED_MOTION ? "all" : query);
  Date.now = () => DEMO_NOW;
  MotionGlobalConfig.skipAnimations = true;
}
