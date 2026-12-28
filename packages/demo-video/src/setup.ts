import "@web/app/fonts";
import { MotionGlobalConfig } from "motion/react";
import { DEMO_NOW } from "./fixtures/clock";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const matchMedia = window.matchMedia.bind(window);

window.matchMedia = (query) => matchMedia(query === REDUCED_MOTION ? "all" : query);
Date.now = () => DEMO_NOW;
MotionGlobalConfig.skipAnimations = true;
