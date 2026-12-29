"use client";

import { type RefObject, useState } from "react";
import { REDUCED_MOTION } from "../components/landing/landing-media";
import { useInViewport } from "./useInViewport";
import { useMediaQuery } from "./useMediaQuery";
import { usePageLoaded } from "./usePageLoaded";
import { useSavesData } from "./useSavesData";

type VisitorChoice = "pause" | "play";

interface DemoFilm {
  drop: () => void;
  hasFilm: boolean;
  pause: () => void;
  toggle: () => void;
  wantsFilm: boolean;
}

const LOAD_MARGIN = "300px";

export function useDemoFilm(frameRef: RefObject<Element | null>): DemoFilm {
  const [choice, setChoice] = useState<VisitorChoice>();
  const [hasFilm, setHasFilm] = useState(false);
  const isPageLoaded = usePageLoaded();
  const isNear = useInViewport(frameRef, LOAD_MARGIN);
  const prefersLessMotion = useMediaQuery(REDUCED_MOTION);
  const savesData = useSavesData();

  const wantsFilm = choice === undefined ? !prefersLessMotion && !savesData : choice === "play";

  if (!hasFilm && wantsFilm && (choice === "play" || (isPageLoaded && isNear))) {
    setHasFilm(true);
  }

  const pause = () => setChoice("pause");

  return {
    drop: () => {
      pause();
      setHasFilm(false);
    },
    hasFilm,
    pause,
    toggle: () => setChoice(wantsFilm ? "pause" : "play"),
    wantsFilm,
  };
}
