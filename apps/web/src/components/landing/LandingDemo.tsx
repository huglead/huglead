"use client";

import { PauseIcon, PlayIcon } from "@heroicons/react/16/solid";
import { ButtonIcon, cn } from "@huglead/ui";
import { useRef, useState } from "react";
import { LANDING_DEMO } from "../../content/marketing-copy";
import { useInViewport } from "../../hooks/useInViewport";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { usePageLoaded } from "../../hooks/usePageLoaded";
import { useSavesData } from "../../hooks/useSavesData";
import { LANDING_DEMO_CUTS } from "./landing-demo-files";
import { REDUCED_MOTION, UNDER_SM } from "./landing-media";
import { LandingDemoFilm } from "./LandingDemoFilm";
import { LandingDemoPicture } from "./LandingDemoPicture";

type VisitorChoice = "pause" | "play";

const LOAD_MARGIN = "300px";

export function LandingDemo() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<VisitorChoice>();
  const [hasFilm, setHasFilm] = useState(false);
  const isPageLoaded = usePageLoaded();
  const isNear = useInViewport(frameRef, LOAD_MARGIN);
  const isInView = useInViewport(frameRef);
  const isPhone = useMediaQuery(UNDER_SM);
  const prefersLessMotion = useMediaQuery(REDUCED_MOTION);
  const savesData = useSavesData();

  const wantsFilm = choice === undefined ? !prefersLessMotion && !savesData : choice === "play";

  if (!hasFilm && wantsFilm && (choice === "play" || (isPageLoaded && isNear))) {
    setHasFilm(true);
  }

  const src = LANDING_DEMO_CUTS[isPhone ? "phone" : "desktop"].video;

  return (
    <div
      className={cn(
        "relative mx-auto aspect-4/5 w-full max-w-260 overflow-clip rounded-landing-panel",
        "bg-landing-sky shadow-landing-price sm:aspect-video landing-tile:rounded-landing-tile",
      )}
      ref={frameRef}
    >
      <div aria-label={LANDING_DEMO.label} className="absolute inset-0" role="img">
        <LandingDemoPicture opening={savesData ? "still" : "poster"} />
        {hasFilm ? (
          <LandingDemoFilm
            key={src}
            onFail={() => {
              setChoice("pause");
              setHasFilm(false);
            }}
            onRefuse={() => setChoice("pause")}
            playing={wantsFilm && isInView}
            src={src}
          />
        ) : null}
      </div>
      {hasFilm || !wantsFilm ? (
        <ButtonIcon
          aria-label={wantsFilm ? LANDING_DEMO.pauseLabel : LANDING_DEMO.playLabel}
          className="absolute right-3 bottom-3 sm:right-4 sm:bottom-4"
          onClick={() => setChoice(wantsFilm ? "pause" : "play")}
          shape="round"
          size="base"
          variant="elevated"
        >
          {wantsFilm ? <PauseIcon /> : <PlayIcon />}
        </ButtonIcon>
      ) : null}
    </div>
  );
}
