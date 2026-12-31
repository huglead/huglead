import "@web/app/fonts";
import { REDUCED_MOTION, UNDER_SM } from "@web/components/landing/landing-media";
import { MotionGlobalConfig } from "motion/react";
import { DEMO_NOW } from "./fixtures/clock";

/** Stops the clock and the app's animations. Call it once, before anything is drawn. */
export function setUpPage(): void {
  const matchMedia = window.matchMedia.bind(window);
  const isTrueHere = (query: string): boolean =>
    query === REDUCED_MOTION ||
    (query === UNDER_SM && document.querySelector("[data-demo-phone]") !== null);

  window.matchMedia = (query) => matchMedia(isTrueHere(query) ? "all" : query);
  Date.now = () => DEMO_NOW;
  MotionGlobalConfig.skipAnimations = true;
}
