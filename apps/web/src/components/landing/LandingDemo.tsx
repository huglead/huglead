"use client";

import { PauseIcon, PlayIcon } from "@heroicons/react/16/solid";
import { ButtonIcon, cn } from "@huglead/ui";
import { useRef } from "react";
import { LANDING_DEMO } from "../../content/marketing-copy";
import { useDemoFilm } from "../../hooks/useDemoFilm";
import { useInViewport } from "../../hooks/useInViewport";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useSavesData } from "../../hooks/useSavesData";
import { LANDING_DEMO_CUTS } from "./landing-demo-files";
import { UNDER_SM } from "./landing-media";
import { LandingDemoFilm } from "./LandingDemoFilm";
import { LandingDemoPicture } from "./LandingDemoPicture";
import { LandingHeadline } from "./LandingHeadline";
import { LandingReveal } from "./LandingReveal";

const HEADING_ID = "demo-heading";

export function LandingDemo() {
  const frameRef = useRef<HTMLDivElement>(null);
  const { drop, hasFilm, pause, toggle, wantsFilm } = useDemoFilm(frameRef);
  const isInView = useInViewport(frameRef);
  const isPhone = useMediaQuery(UNDER_SM);
  const savesData = useSavesData();
  const src = LANDING_DEMO_CUTS[isPhone ? "phone" : "desktop"].video;

  return (
    <section
      aria-labelledby={HEADING_ID}
      className={cn(
        "bg-linear-to-b/srgb from-landing-scene-low to-landing-fog to-60%",
        "px-5 pt-24 pb-10 sm:px-6",
      )}
    >
      <LandingHeadline
        className="text-center"
        first={LANDING_DEMO.first}
        id={HEADING_ID}
        second={LANDING_DEMO.second}
        size="section"
      />
      <LandingReveal className="mx-auto mt-10 max-w-300">
        <div
          className={cn(
            "relative aspect-4/5 w-full overflow-clip rounded-landing-panel bg-landing-sky",
            "shadow-landing-price sm:aspect-video landing-tile:rounded-landing-tile",
            "reveal-waiting:translate-y-6 reveal-shown:transition-[translate]",
            "reveal-shown:duration-500 reveal-shown:ease-arrival",
          )}
          ref={frameRef}
        >
          <div aria-label={LANDING_DEMO.label} className="absolute inset-0" role="img">
            <LandingDemoPicture opening={savesData ? "still" : "poster"} />
            {hasFilm ? (
              <LandingDemoFilm
                key={src}
                onFail={drop}
                onRefuse={pause}
                playing={wantsFilm && isInView}
                src={src}
              />
            ) : null}
          </div>
          {hasFilm || !wantsFilm ? (
            <ButtonIcon
              aria-label={wantsFilm ? LANDING_DEMO.pauseLabel : LANDING_DEMO.playLabel}
              className="absolute right-3 bottom-3 sm:right-4 sm:bottom-4"
              onClick={toggle}
              shape="round"
              size="base"
              variant="elevated"
            >
              {wantsFilm ? <PauseIcon /> : <PlayIcon />}
            </ButtonIcon>
          ) : null}
        </div>
      </LandingReveal>
    </section>
  );
}
